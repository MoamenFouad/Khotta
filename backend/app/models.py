from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base

TASK_STATUSES = ["backlog", "todo", "in_progress", "review", "done"]
PRIORITIES = ["low", "medium", "high", "urgent"]


def utcnow() -> datetime:
    """Naive UTC. Every datetime in the database is naive UTC."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    email: Mapped[str] = mapped_column(String(200), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(200))
    timezone: Mapped[str] = mapped_column(String(64), default="Africa/Cairo")
    brief_hour: Mapped[int] = mapped_column(Integer, default=8)  # local hour for the morning brief
    ai_auto_approve: Mapped[bool] = mapped_column(Boolean, default=False)
    ai_language: Mapped[str] = mapped_column(String(8), default="en")  # assistant replies: en | ar
    roast_ok: Mapped[bool] = mapped_column(Boolean, default=False)    # opted in to roasts when slacking
    roast_level: Mapped[str] = mapped_column(String(10), default="spicy")  # mild | spicy
    remind_every: Mapped[int] = mapped_column(Integer, default=4)  # hours between task reminders, 0 = off
    quiet_start: Mapped[int] = mapped_column(Integer, default=23)  # no reminders from this local hour...
    quiet_end: Mapped[int] = mapped_column(Integer, default=9)     # ...until this one
    mcp_token_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)  # Claude connector link
    photo_version: Mapped[int] = mapped_column(Integer, default=0)  # 0 = no photo, shows a letter
    google_sub: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)  # Sign in with Google
    apple_sub: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)   # Sign in with Apple
    whats_new_seen: Mapped[str | None] = mapped_column(String(20), nullable=True)  # newest What's new release seen, e.g. 2026-12-13
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Workspace(Base):
    """A team. Today there is one; the schema is ready for many when this becomes a product."""

    __tablename__ = "workspaces"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    invite_code: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class WorkspaceMember(Base):
    __tablename__ = "workspace_members"
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    role: Mapped[str] = mapped_column(String(20), default="member")  # owner | member


class Project(Base):
    __tablename__ = "projects"
    id: Mapped[int] = mapped_column(primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(Text, default="")
    brief: Mapped[str | None] = mapped_column(Text, nullable=True)  # the planner's design: goal, scope, architecture, risks
    color: Mapped[str] = mapped_column(String(16), default="#2D5BFF")
    deadline: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="active")  # active | archived
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    photo_version: Mapped[int] = mapped_column(Integer, default=0)  # 0 = no photo, shows a letter
    # Khotta in the project's group chat (any member can change these)
    chat_khotta: Mapped[bool] = mapped_column(Boolean, default=True)       # Khotta is in the chat at all
    chat_mode: Mapped[str] = mapped_column(String(10), default="mention")  # mention | ideas (also jumps in)
    chat_ideas: Mapped[bool] = mapped_column(Boolean, default=True)        # may suggest ideas and next steps
    chat_tasks: Mapped[bool] = mapped_column(Boolean, default=True)        # may propose tasks (someone approves)
    chat_catchup: Mapped[bool] = mapped_column(Boolean, default=True)      # may sum up what you missed
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    members: Mapped[list["ProjectMember"]] = relationship(cascade="all, delete-orphan", lazy="selectin")


class ProjectMember(Base):
    __tablename__ = "project_members"
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    role: Mapped[str] = mapped_column(String(20), default="member")  # admin | member


class Task(Base):
    __tablename__ = "tasks"
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(240))
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(20), default="todo", index=True)
    priority: Mapped[str] = mapped_column(String(10), default="medium")
    assignee_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    due_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, index=True)
    estimate_hours: Mapped[float | None] = mapped_column(Float, nullable=True)
    start_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)  # planned start, optional
    position: Mapped[float] = mapped_column(Float, default=0)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # Where an imported task came from: "classroom" with the Classroom coursework id and its link.
    source: Mapped[str | None] = mapped_column(String(20), nullable=True)
    external_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    external_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    external_meta: Mapped[str | None] = mapped_column(Text, nullable=True)  # JSON: repo, number, state, course...
    # Everyone on the task. assignee_id stays as the first (lead) person so older code keeps working.
    assignee_links: Mapped[list["TaskAssignee"]] = relationship(
        cascade="all, delete-orphan", lazy="selectin", order_by="TaskAssignee.position")

    @property
    def assignee_ids(self) -> list[int]:
        ids = [a.user_id for a in self.assignee_links]
        if self.assignee_id and self.assignee_id not in ids:
            ids.insert(0, self.assignee_id)
        return ids

    @property
    def shared(self) -> bool:
        return len(self.assignee_ids) > 1

    @property
    def done_ids(self) -> list[int]:
        """People who finished their part of a shared task (everyone, once the task is done)."""
        if self.status == "done":
            return self.assignee_ids
        return [a.user_id for a in self.assignee_links if a.done_at] if self.shared else []

    @property
    def pending_ids(self) -> list[int]:
        """People who still have work on this task."""
        done = set(self.done_ids)
        return [u for u in self.assignee_ids if u not in done]

    def done_for(self, user_id: int) -> bool:
        return self.status == "done" or user_id in self.done_ids

    def done_at_for(self, user_id: int) -> "datetime | None":
        """When this person finished: their part on a shared task, otherwise the task itself."""
        link = next((a for a in self.assignee_links if a.user_id == user_id), None)
        if self.shared and link and link.done_at:
            return link.done_at
        return self.completed_at if self.status == "done" else None


class TaskAssignee(Base):
    __tablename__ = "task_assignees"
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True, index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    # On a shared task each person marks their own part done; the task closes when everyone has.
    done_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class TaskDependency(Base):
    """task_id cannot start until depends_on_id is done."""

    __tablename__ = "task_dependencies"
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)
    depends_on_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)


class PushSubscription(Base):
    __tablename__ = "push_subscriptions"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    endpoint: Mapped[str] = mapped_column(Text, unique=True)
    p256dh: Mapped[str] = mapped_column(String(255))
    auth: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Notification(Base):
    __tablename__ = "notifications"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(40))
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text, default="")
    url: Mapped[str] = mapped_column(String(300), default="/")
    read_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)


class ReminderLog(Base):
    """Makes scheduled reminders idempotent: one row per (reminder key)."""

    __tablename__ = "reminder_log"
    __table_args__ = (UniqueConstraint("key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ChatMessage(Base):
    __tablename__ = "chat_messages"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(16))  # user | assistant
    content: Mapped[str] = mapped_column(Text)
    via_voice: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class PendingAction(Base):
    __tablename__ = "pending_actions"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    message_id: Mapped[int | None] = mapped_column(ForeignKey("chat_messages.id", ondelete="CASCADE"), nullable=True)
    # Set when Khotta proposed it in a project's group chat: anyone in the project can approve it.
    group_message_id: Mapped[int | None] = mapped_column(ForeignKey("group_messages.id", ondelete="CASCADE"), nullable=True, index=True)
    tool: Mapped[str] = mapped_column(String(60))
    args: Mapped[dict] = mapped_column(JSON)
    summary: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending | done | rejected | failed
    result: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Activity(Base):
    __tablename__ = "activity"
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    task_id: Mapped[int | None] = mapped_column(ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True)
    action: Mapped[str] = mapped_column(String(40))
    detail: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)


class ChecklistItem(Base):
    """Small steps inside a task."""
    __tablename__ = "checklist_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(String(240))
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    position: Mapped[float] = mapped_column(Float, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class TaskComment(Base):
    __tablename__ = "task_comments"
    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ChatAttachment(Base):
    """A file sent to the assistant, kept as extracted text so follow-up messages can use it."""
    __tablename__ = "chat_attachments"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    message_id: Mapped[int | None] = mapped_column(ForeignKey("chat_messages.id", ondelete="CASCADE"), nullable=True, index=True)
    filename: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(60))
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Photo(Base):
    """A profile or project photo, already resized to WebP. kind: user | project (cover) | project_thumb."""
    __tablename__ = "photos"
    __table_args__ = (UniqueConstraint("kind", "owner_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(20))
    owner_id: Mapped[int] = mapped_column(Integer, index=True)  # users.id or projects.id, by kind
    data: Mapped[bytes] = mapped_column(LargeBinary)
    mime: Mapped[str] = mapped_column(String(40), default="image/webp")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class GroupMessage(Base):
    """A message in a project's group chat. user_id None means Khotta wrote it (asked_by: who summoned it)."""
    __tablename__ = "group_messages"
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    asked_by: Mapped[int | None] = mapped_column(Integer, nullable=True)
    body: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(String(10), default="text")  # text | voice | photo | file
    media_id: Mapped[int | None] = mapped_column(Integer, nullable=True)       # chat_media.id
    reply_to_id: Mapped[int | None] = mapped_column(Integer, nullable=True)    # the message this answers
    transcript: Mapped[str | None] = mapped_column(Text, nullable=True)        # what a voice note says
    deleted: Mapped[bool] = mapped_column(Boolean, default=False)              # unsent by its author
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ChatMedia(Base):
    """A voice note, photo or file sent in a group chat. Served from a signed link."""
    __tablename__ = "chat_media"
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    kind: Mapped[str] = mapped_column(String(10))  # voice | photo | file
    mime: Mapped[str] = mapped_column(String(100))
    filename: Mapped[str] = mapped_column(String(200), default="")
    size: Mapped[int] = mapped_column(Integer, default=0)
    duration: Mapped[float | None] = mapped_column(Float, nullable=True)  # seconds, voice notes
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    data: Mapped[bytes] = mapped_column(LargeBinary)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class GroupReaction(Base):
    """One reaction per person per message, like WhatsApp."""
    __tablename__ = "group_reactions"
    message_id: Mapped[int] = mapped_column(ForeignKey("group_messages.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    emoji: Mapped[str] = mapped_column(String(16))


class Material(Base):
    """Course material (slides, notes) a squad added to a project, read into text once."""
    __tablename__ = "materials"
    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    filename: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(60), default="")  # "PDF, 30 pages", "slides, 42"
    pages: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class MaterialChunk(Base):
    """A page or slide of course material: what the study search looks through."""
    __tablename__ = "material_chunks"
    id: Mapped[int] = mapped_column(primary_key=True)
    material_id: Mapped[int] = mapped_column(ForeignKey("materials.id", ondelete="CASCADE"), index=True)
    project_id: Mapped[int] = mapped_column(Integer, index=True)
    page: Mapped[int] = mapped_column(Integer, default=0)  # page or slide number, 0 when the file has none
    text: Mapped[str] = mapped_column(Text)


class GroupRead(Base):
    """Where each person is in each group chat, and whether they muted it."""
    __tablename__ = "group_reads"
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    last_read_id: Mapped[int] = mapped_column(Integer, default=0)
    muted: Mapped[bool] = mapped_column(Boolean, default=False)


class Nudge(Base):
    """A teammate nudged someone about a task. At most one per task and person a day."""
    __tablename__ = "nudges"
    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    from_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    to_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ClassroomLink(Base):
    """Which Khotta project a person's Google Classroom course goes into. project_id None = skipped."""

    __tablename__ = "classroom_links"
    __table_args__ = (UniqueConstraint("user_id", "course_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    course_id: Mapped[str] = mapped_column(String(64), index=True)
    course_name: Mapped[str] = mapped_column(String(200), default="")
    project_id: Mapped[int | None] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), nullable=True)
    synced_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ClassroomAuth(Base):
    """A person's Google Classroom connection for automatic sync: their refresh token, encrypted."""

    __tablename__ = "classroom_auth"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    refresh_enc: Mapped[str] = mapped_column(Text)
    connected_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    last_sync: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_error: Mapped[str | None] = mapped_column(String(300), nullable=True)


class GitHubAuth(Base):
    """A person's GitHub connection: their OAuth token (encrypted) and the project their GitHub work goes into."""

    __tablename__ = "github_auth"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    token_enc: Mapped[str] = mapped_column(Text)
    login: Mapped[str] = mapped_column(String(100), default="")
    scopes: Mapped[str] = mapped_column(String(300), default="")
    project_id: Mapped[int | None] = mapped_column(ForeignKey("projects.id", ondelete="SET NULL"), nullable=True)
    connected_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    last_sync: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    next_poll: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)  # GitHub's X-Poll-Interval
    last_modified: Mapped[str | None] = mapped_column(String(64), nullable=True)  # for If-Modified-Since
    last_error: Mapped[str | None] = mapped_column(String(300), nullable=True)
