//! `/api/orders`: a normal REST resource, the server side of `examples/rest_orders.gembarq`.
//!
//! | Request | Answer |
//! |---|---|
//! | `GET /orders?status=open&status=hold&q=text&page=1&pageSize=8` | `{ items, total }` |
//! | `GET /orders/{id}` | one order, or `404` |
//! | `POST /orders` | `201` and the new order; `422` when the quantity is not positive |
//! | `PATCH` or `PUT /orders/{id}` with `If-Match: <version>` | the changed order; `412` when somebody else changed it |
//! | `DELETE /orders/{id}` | `204` |
//!
//! Errors are `{ "message": "…" }`. Change `examples/rest_orders.mocks.json` along with it.

use std::sync::Arc;

use axum::extract::{Path, RawQuery, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{Map, Value, json};

use crate::{MockState, lock};

type Order = Map<String, Value>;

/// The orders, newest first.
#[derive(Debug)]
pub struct Orders(Vec<Order>);

impl Default for Orders {
    fn default() -> Self {
        let made = |n: u32, part: &str, quantity: u32, status: &str, note: Value| {
            let row = json!({
                "id": format!("WO-{n}"), "partNo": part, "quantity": quantity, "status": status,
                "note": note, "version": 1, "updatedAt": "2026-12-01T08:00:00Z",
            });
            row.as_object().cloned().unwrap_or_default()
        };
        Self(vec![
            made(1003, "PCB-200", 50, "hold", json!("Waiting for parts")),
            made(1002, "PCB-100", 20, "open", Value::Null),
            made(1001, "PCB-100", 35, "done", Value::Null),
        ])
    }
}

fn no(code: StatusCode, message: impl Into<String>) -> Response {
    (code, axum::Json(json!({ "message": message.into() }))).into_response()
}

fn missing(id: &str) -> Response {
    no(StatusCode::NOT_FOUND, format!("There is no {id}"))
}

fn text<'a>(o: &'a Order, field: &str) -> &'a str {
    o.get(field).and_then(Value::as_str).unwrap_or_default()
}

pub async fn list(State(st): State<Arc<MockState>>, RawQuery(raw): RawQuery) -> Response {
    let asked: Vec<(String, String)> =
        url::form_urlencoded::parse(raw.unwrap_or_default().as_bytes())
            .into_owned()
            .collect();
    let all = |name: &str| -> Vec<&str> {
        asked
            .iter()
            .filter(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
            .collect()
    };
    let number =
        |name: &str, or: usize| all(name).first().and_then(|v| v.parse().ok()).unwrap_or(or);
    let (status, search) = (all("status"), all("q").concat().to_lowercase());
    let orders = lock(&st.orders);
    let found: Vec<&Order> = orders
        .0
        .iter()
        .filter(|o| status.is_empty() || status.contains(&text(o, "status")))
        .filter(|o| {
            ["id", "partNo", "note"]
                .iter()
                .any(|f| text(o, f).to_lowercase().contains(&search))
        })
        .collect();
    let size = number("pageSize", 50).max(1);
    let skip = number("page", 1).saturating_sub(1) * size;
    let items: Vec<&&Order> = found.iter().skip(skip).take(size).collect();
    axum::Json(json!({ "items": items, "total": found.len() })).into_response()
}

pub async fn one(State(st): State<Arc<MockState>>, Path(id): Path<String>) -> Response {
    match lock(&st.orders).0.iter().find(|o| text(o, "id") == id) {
        Some(o) => axum::Json(o).into_response(),
        None => missing(&id),
    }
}

pub async fn add(
    State(st): State<Arc<MockState>>,
    axum::Json(sent): axum::Json<Order>,
) -> Response {
    if sent.get("quantity").and_then(Value::as_i64).unwrap_or(0) < 1 {
        return no(
            StatusCode::UNPROCESSABLE_ENTITY,
            "The quantity must be 1 or more",
        );
    }
    let mut orders = lock(&st.orders);
    let next = orders
        .0
        .iter()
        .filter_map(|o| text(o, "id").strip_prefix("WO-")?.parse::<u32>().ok())
        .max()
        .unwrap_or(1000)
        + 1;
    let mut order = json!({ "status": "open", "note": null, "version": 1, "updatedAt": "2026-12-01T09:00:00Z" })
        .as_object()
        .cloned()
        .unwrap_or_default();
    order.extend(sent);
    order.insert("id".into(), json!(format!("WO-{next}")));
    orders.0.insert(0, order.clone());
    (StatusCode::CREATED, axum::Json(order)).into_response()
}

/// `If-Match` names another version than the stored one.
fn stale(headers: &HeaderMap, order: &Order) -> Option<Response> {
    let wants = headers.get("if-match")?.to_str().ok()?.trim_matches('"');
    let has = order.get("version").map(Value::to_string)?;
    (wants != "*" && wants != has).then(|| {
        no(
            StatusCode::PRECONDITION_FAILED,
            "Somebody else changed this in the meantime",
        )
    })
}

pub async fn change(
    State(st): State<Arc<MockState>>,
    Path(id): Path<String>,
    headers: HeaderMap,
    axum::Json(mut sent): axum::Json<Order>,
) -> Response {
    let mut orders = lock(&st.orders);
    let Some(order) = orders.0.iter_mut().find(|o| text(o, "id") == id) else {
        return missing(&id);
    };
    if let Some(r) = stale(&headers, order) {
        return r;
    }
    let version = order.get("version").and_then(Value::as_i64).unwrap_or(0) + 1;
    sent.remove("id");
    order.extend(sent);
    order.insert("version".into(), json!(version));
    axum::Json(&*order).into_response()
}

pub async fn remove(
    State(st): State<Arc<MockState>>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Response {
    let mut orders = lock(&st.orders);
    let Some(at) = orders.0.iter().position(|o| text(o, "id") == id) else {
        return missing(&id);
    };
    if let Some(r) = stale(&headers, &orders.0[at]) {
        return r;
    }
    orders.0.remove(at);
    StatusCode::NO_CONTENT.into_response()
}
