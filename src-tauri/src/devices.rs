//! Automatic device assignment: groups clips by the camera make/model in
//! their metadata and gives each group a `Device` with a default nickname
//! the user can then rename.
//!
//! Make/model can't tell two identical phones apart (two iPhone 15s look the
//! same in metadata), so this only produces a starting point; the user can
//! move individual clips to another device in the UI.

use std::collections::HashMap;

use uuid::Uuid;

use crate::models::{Device, Project};

/// Gives every clip that has no device (or points at a device that no longer
/// exists) the device matching its source file's make/model, creating
/// devices as needed. Clips the user already assigned are left alone, and
/// clips whose source has no make or model stay unassigned.
pub fn assign_devices(project: &mut Project) {
    assign_devices_where(project, |_| true);
}

/// `assign_devices`, limited to clips for which `include(source_file_id)`
/// is true. Used after re-reading metadata on open, so only clips whose
/// make/model just became known are touched - a clip the user deliberately
/// marked "unknown device" stays that way.
pub fn assign_devices_where(project: &mut Project, include: impl Fn(&str) -> bool) {
    let source_make_model: HashMap<&str, (Option<String>, Option<String>)> = project
        .source_files
        .iter()
        .map(|s| (s.id.as_str(), (clean(&s.make), clean(&s.model))))
        .collect();

    for clip in &mut project.clips {
        if !include(&clip.source_file_id) {
            continue;
        }
        let already_valid = clip
            .device_nickname_id
            .as_ref()
            .is_some_and(|id| project.devices.iter().any(|d| &d.id == id));
        if already_valid {
            continue;
        }
        clip.device_nickname_id = None;

        let Some((make, model)) = source_make_model.get(clip.source_file_id.as_str()) else {
            continue;
        };
        if make.is_none() && model.is_none() {
            continue;
        }

        // First device detected with this make/model wins, so a renamed one
        // (e.g. "Sam's phone") keeps collecting that model's new clips.
        let existing = project
            .devices
            .iter()
            .find(|d| (d.make.is_some() || d.model.is_some()) && &d.make == make && &d.model == model);
        let device_id = match existing {
            Some(d) => d.id.clone(),
            None => {
                let device = Device {
                    id: Uuid::new_v4().to_string(),
                    nickname: default_nickname(make.as_deref(), model.as_deref()),
                    make: make.clone(),
                    model: model.clone(),
                    clock_offset_seconds: 0,
                };
                let id = device.id.clone();
                project.devices.push(device);
                id
            }
        };
        clip.device_nickname_id = Some(device_id);
    }
}

/// "DJI Mini 4 Pro" from make "DJI" + model "Mini 4 Pro", without repeating
/// the make when the model already starts with it ("Canon" + "Canon EOS R6").
pub fn default_nickname(make: Option<&str>, model: Option<&str>) -> String {
    match (make, model) {
        (Some(make), Some(model)) if model.to_lowercase().starts_with(&make.to_lowercase()) => {
            model.to_string()
        }
        (Some(make), Some(model)) => format!("{make} {model}"),
        (Some(only), None) | (None, Some(only)) => only.to_string(),
        (None, None) => "Unknown device".to_string(),
    }
}

/// Trims whitespace and treats empty strings as missing - some cameras pad
/// these fields with spaces.
fn clean(value: &Option<String>) -> Option<String> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{Clip, InOutRange, SourceFile};

    fn project(sources: &[(Option<&str>, Option<&str>)]) -> Project {
        let source_files = sources
            .iter()
            .enumerate()
            .map(|(i, (make, model))| SourceFile {
                id: format!("s{i}"),
                path: format!("/v/{i}.mp4"),
                hash: format!("h{i}"),
                filename: format!("{i}.mp4"),
                duration_seconds: Some(1.0),
                make: make.map(str::to_string),
                model: model.map(str::to_string),
                captured_at: None,
                gps: None,
                width: None,
                height: None,
                fps: None,
                thumbnail_path: None,
                raw_metadata: serde_json::json!({}),
            })
            .collect::<Vec<_>>();
        let clips = (0..sources.len())
            .map(|i| Clip {
                id: format!("c{i}"),
                source_file_id: format!("s{i}"),
                in_out_ranges: vec![InOutRange { start_seconds: 0.0, end_seconds: 1.0 }],
                include: true,
                device_nickname_id: None,
                manual_overrides: None,
            })
            .collect();
        Project {
            schema_version: 2,
            created_at: String::new(),
            modified_at: String::new(),
            source_files,
            clips,
            devices: vec![],
        }
    }

    fn device_of(p: &Project, clip: usize) -> Option<&Device> {
        let id = p.clips[clip].device_nickname_id.as_ref()?;
        p.devices.iter().find(|d| &d.id == id)
    }

    #[test]
    fn groups_clips_by_make_and_model() {
        let mut p = project(&[
            (Some("DJI"), Some("Mini 4 Pro")),
            (Some("Apple"), Some("iPhone 15")),
            (Some("DJI"), Some("Mini 4 Pro")),
            (None, None),
        ]);
        assign_devices(&mut p);
        assert_eq!(p.devices.len(), 2);
        assert_eq!(device_of(&p, 0).unwrap().nickname, "DJI Mini 4 Pro");
        assert_eq!(device_of(&p, 1).unwrap().nickname, "Apple iPhone 15");
        assert_eq!(p.clips[0].device_nickname_id, p.clips[2].device_nickname_id);
        assert!(p.clips[3].device_nickname_id.is_none(), "no make/model stays unknown");
    }

    #[test]
    fn keeps_user_assignments_and_renames() {
        let mut p = project(&[(Some("Apple"), Some("iPhone 15")), (Some("Apple"), Some("iPhone 15"))]);
        assign_devices(&mut p);
        // User renames the auto device and moves clip 1 to a second, hand-made device.
        p.devices[0].nickname = "Sam's phone".into();
        p.devices.push(Device {
            id: "alex".into(),
            nickname: "Alex's phone".into(),
            make: None,
            model: None,
            clock_offset_seconds: 0,
        });
        p.clips[1].device_nickname_id = Some("alex".into());

        assign_devices(&mut p);
        assert_eq!(p.devices.len(), 2, "no duplicate device created");
        assert_eq!(device_of(&p, 0).unwrap().nickname, "Sam's phone");
        assert_eq!(p.clips[1].device_nickname_id.as_deref(), Some("alex"));
    }

    #[test]
    fn repairs_dangling_device_ids() {
        let mut p = project(&[(Some("GoPro"), Some("HERO12 Black"))]);
        p.clips[0].device_nickname_id = Some("deleted".into());
        assign_devices(&mut p);
        assert_eq!(device_of(&p, 0).unwrap().nickname, "GoPro HERO12 Black");
    }

    #[test]
    fn whitespace_only_make_counts_as_missing() {
        let mut p = project(&[(Some("  "), Some(" HERO12 ")), (None, Some("HERO12"))]);
        assign_devices(&mut p);
        assert_eq!(p.devices.len(), 1);
        assert_eq!(p.devices[0].nickname, "HERO12");
    }

    #[test]
    fn reopening_fills_devices_from_stored_metadata_but_respects_unknown_choices() {
        // Imported by an older mapping: no make/model found, all unknown.
        let mut p = project(&[(None, None), (None, None), (Some("Apple"), Some("iPhone 15"))]);
        p.source_files[0].raw_metadata = serde_json::json!({ "QuickTime:AndroidModel": "Pixel 8" });
        p.source_files[1].raw_metadata = serde_json::json!({ "QuickTime:Encoder": "Lavf60" });
        // The user deliberately marked the iPhone clip "unknown device".
        p.clips[2].device_nickname_id = None;

        let refreshed = crate::metadata::refresh_device_fields(&mut p);
        assert_eq!(refreshed, vec!["s0".to_string()]);
        assign_devices_where(&mut p, |id| refreshed.iter().any(|r| r == id));

        assert_eq!(device_of(&p, 0).unwrap().nickname, "Pixel 8");
        assert!(p.clips[1].device_nickname_id.is_none(), "still nothing to go on");
        assert!(p.clips[2].device_nickname_id.is_none(), "user's unknown choice kept");
    }

    #[test]
    fn nickname_does_not_repeat_the_make() {
        assert_eq!(default_nickname(Some("Canon"), Some("Canon EOS R6")), "Canon EOS R6");
        assert_eq!(default_nickname(Some("DJI"), Some("Mini 4 Pro")), "DJI Mini 4 Pro");
        assert_eq!(default_nickname(None, None), "Unknown device");
    }
}
