//! Upgrades project files written by older versions of the app.
//!
//! Each schema bump adds one step here, so a file from any older version is
//! walked forward one version at a time to `SCHEMA_VERSION`. Upgrading only
//! happens in memory; the file on disk changes when the user saves.

use serde_json::Value;

use crate::devices::assign_devices;
use crate::models::{Project, SCHEMA_VERSION};

/// Parses a project file's JSON, upgrading it to the current schema.
pub fn upgrade_project(value: Value) -> Result<Project, String> {
    let version = value
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .ok_or("this file has no schemaVersion, so it isn't a project file")?;

    if version > u64::from(SCHEMA_VERSION) {
        return Err(format!(
            "this project was saved by a newer version of the app (schema version {version}; \
             this app supports up to {SCHEMA_VERSION}). Update the app to open it."
        ));
    }
    if version == 0 {
        return Err("schema version 0 is not a valid project version".into());
    }

    let mut project: Project =
        serde_json::from_value(value).map_err(|e| format!("invalid project file: {e}"))?;

    if project.schema_version == 1 {
        v1_to_v2(&mut project);
    }
    if project.schema_version == 2 {
        v2_to_v3(&mut project);
    }

    debug_assert_eq!(project.schema_version, SCHEMA_VERSION);
    Ok(project)
}

/// v2 added `devices`. Build them from each clip's make/model, exactly as a
/// fresh import would.
fn v1_to_v2(project: &mut Project) {
    assign_devices(project);
    project.schema_version = 2;
}

/// v3 added `Device.clock_offset_seconds`, which serde already defaulted to
/// 0 (no correction) while parsing, so only the version changes.
fn v2_to_v3(project: &mut Project) {
    project.schema_version = 3;
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn v1_file() -> Value {
        json!({
            "schemaVersion": 1,
            "createdAt": "2026-01-01T00:00:00Z",
            "modifiedAt": "2026-01-01T00:00:00Z",
            "sourceFiles": [{
                "id": "s0", "path": "/v/a.mp4", "hash": "h", "filename": "a.mp4",
                "durationSeconds": 5.0, "make": "DJI", "model": "Mini 4 Pro",
                "capturedAt": null, "gps": null, "width": null, "height": null,
                "fps": null, "thumbnailPath": null, "rawMetadata": {}
            }],
            "clips": [{
                "id": "c0", "sourceFileId": "s0",
                "inOutRanges": [{ "startSeconds": 0.0, "endSeconds": 5.0 }],
                "include": false, "deviceNicknameId": null, "manualOverrides": null
            }]
        })
    }

    #[test]
    fn v1_file_gains_devices_and_keeps_culling_decisions() {
        let p = upgrade_project(v1_file()).unwrap();
        assert_eq!(p.schema_version, SCHEMA_VERSION);
        assert_eq!(p.devices.len(), 1);
        assert_eq!(p.devices[0].nickname, "DJI Mini 4 Pro");
        assert_eq!(p.clips[0].device_nickname_id.as_deref(), Some(p.devices[0].id.as_str()));
        assert!(!p.clips[0].include, "rejected clip stays rejected");
    }

    #[test]
    fn v2_file_keeps_devices_and_gets_zero_clock_offsets() {
        let mut v = v1_file();
        v["schemaVersion"] = json!(2);
        v["devices"] = json!([{ "id": "d", "nickname": "Drone", "make": "DJI", "model": "Mini 4 Pro" }]);
        v["clips"][0]["deviceNicknameId"] = json!("d");
        let p = upgrade_project(v).unwrap();
        assert_eq!(p.schema_version, SCHEMA_VERSION);
        assert_eq!(p.devices.len(), 1);
        assert_eq!(p.devices[0].nickname, "Drone");
        assert_eq!(p.devices[0].clock_offset_seconds, 0);
    }

    #[test]
    fn current_version_loads_unchanged() {
        let mut v = v1_file();
        v["schemaVersion"] = json!(SCHEMA_VERSION);
        v["devices"] = json!([{ "id": "d", "nickname": "Drone", "make": "DJI", "model": "Mini 4 Pro",
                                "clockOffsetSeconds": 46800 }]);
        v["clips"][0]["deviceNicknameId"] = json!("d");
        v["clips"][0]["manualOverrides"] = json!({ "capturedAt": "2024-12-10T09:00:00", "make": null, "model": null });
        let p = upgrade_project(v).unwrap();
        assert_eq!(p.devices[0].clock_offset_seconds, 46800);
        assert_eq!(
            p.clips[0].manual_overrides.as_ref().unwrap().captured_at.as_deref(),
            Some("2024-12-10T09:00:00")
        );
    }

    #[test]
    fn newer_version_is_rejected_with_a_clear_message() {
        let mut v = v1_file();
        v["schemaVersion"] = json!(99);
        let err = upgrade_project(v).unwrap_err();
        assert!(err.contains("newer version"), "{err}");
    }

    #[test]
    fn missing_version_is_rejected() {
        let err = upgrade_project(json!({ "hello": "world" })).unwrap_err();
        assert!(err.contains("schemaVersion"), "{err}");
    }
}
