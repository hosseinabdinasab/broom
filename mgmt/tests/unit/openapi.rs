use super::*;

fn json() -> serde_json::Value {
    serde_json::to_value(document()).unwrap()
}

#[test]
fn document_is_openapi_3_and_serializes() {
    let d = json();
    assert!(d["openapi"].as_str().unwrap().starts_with("3."));
    assert_eq!(d["info"]["title"], "Broom API");
    assert!(d["components"]["securitySchemes"]["session"].is_object());
}

#[test]
fn access_comes_from_the_guards_own_table() {
    let d = json();
    // A client machine's call: no sign-in.
    let report = &d["paths"]["/api/disks/report"]["post"];
    assert_eq!(report["x-broom-access"], "public");
    assert_eq!(report["security"], serde_json::json!([{}]));
    // The web page's call: a session, and an owner's (a change nobody listed is the owner's).
    let hide = &d["paths"]["/api/disks/hide"]["post"];
    assert_eq!(hide["x-broom-access"], "owner");
    assert_eq!(hide["security"], serde_json::json!([{ "session": [] }]));
    // Looking is for every signed-in account.
    assert_eq!(d["paths"]["/api/disks"]["get"]["x-broom-access"], "any");
}

#[test]
fn describe_names_the_permissions() {
    use crate::auth::{Need, Perm, describe};
    assert_eq!(describe(&Need::Any), "any");
    assert_eq!(describe(&Need::Owner), "owner");
    assert_eq!(
        describe(&Need::Perm(&[Perm::Wake, Perm::Power])),
        "perm: wake, power (or owner)"
    );
}
