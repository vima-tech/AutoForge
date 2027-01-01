use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, sqlx::FromRow)]
pub struct DeliveryServer {
    pub id: String,
    pub project_id: String,
    pub environment: String,
    pub purpose: String,
    pub host: String,
    pub port: i64,
    pub owner: String,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct ReleaseRecord {
    pub id: String,
    pub project_id: String,
    pub target_env: String,
    pub version: Option<String>,
    pub status: String,
    pub completed_at: Option<String>,
    pub confirmed_at: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct WorkItem {
    pub project_id: String,
    pub issue_id: String,
    pub cr_id: Option<String>,
    pub title: String,
    pub status: String,
    pub updated_at: String,
}
