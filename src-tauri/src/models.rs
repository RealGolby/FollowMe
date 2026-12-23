use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub color: String,
    pub position: i64,
    pub archived: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    pub id: String,
    pub platform: String,
    pub name: String,
    pub login: String,
    pub language: String,
    pub url: String,
    pub position: i64,
    pub archived: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Video {
    pub id: String,
    pub title: String,
    pub project_id: Option<String>,
    pub format: String,
    pub stage: String,
    pub notes: String,
    pub folder: String,
    pub target_date: Option<String>,
    pub archived: bool,
    #[serde(default)]
    pub position: i64,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scene {
    pub id: String,
    pub spoken: String,
    pub visual: String,
    pub on_screen: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Script {
    pub id: String,
    pub video_id: String,
    pub language: String,
    #[serde(default)]
    pub updated_at: String,
    pub text: String,
    /// Empty unless the script was split into scenes. Then they hold everything.
    pub scenes: Vec<Scene>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Todo {
    pub id: String,
    pub title: String,
    pub video_id: Option<String>,
    pub due_date: Option<String>,
    pub done_at: Option<String>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Post {
    pub id: String,
    pub video_id: String,
    pub channel_id: String,
    pub status: String,
    pub publish_at: Option<String>,
    pub title: String,
    pub caption: String,
    pub url: String,
    #[serde(default)]
    pub created_at: String,
    /// The video on the platform. Only a sync changes this and `missing`.
    #[serde(default)]
    pub external_id: String,
    #[serde(default)]
    pub missing: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    pub channel_id: String,
    /// The channel's name on the platform.
    pub title: String,
    pub project_id: Option<String>,
    pub synced_at: Option<String>,
    pub error: String,
    pub signed_out: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostNumbers {
    pub post_id: String,
    pub day: String,
    pub views: Option<i64>,
    pub likes: Option<i64>,
    pub comments: Option<i64>,
    pub shares: Option<i64>,
    pub saves: Option<i64>,
    pub followers_gained: Option<i64>,
    pub watch_hours: Option<f64>,
    pub avg_watched: Option<f64>,
    pub click_rate: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelNumbers {
    pub channel_id: String,
    pub day: String,
    pub followers: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub data_dir: String,
    pub projects: Vec<Project>,
    pub channels: Vec<Channel>,
    pub videos: Vec<Video>,
    pub scripts: Vec<Script>,
    pub todos: Vec<Todo>,
    pub posts: Vec<Post>,
    pub post_numbers: Vec<PostNumbers>,
    pub channel_numbers: Vec<ChannelNumbers>,
    pub links: Vec<Link>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupFile {
    pub name: String,
    pub created_at: String,
    pub size: u64,
}
