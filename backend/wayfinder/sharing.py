"""Projects shared with other users.

A shared project stays in its owner's store. A recipient works on it through
``SharedStore``, which only reaches that one project and its data sets. Viewers
can read; editors can also change pages, bookmarks, snapshots and galleries.
Queries run with the recipient's own Google access, so Wayfinder gives the
recipient read access to the project's sample tables, and only after checking
that the recipient can read each source table or file.
"""

from __future__ import annotations

import logging
from typing import Any

from .meta import MetaStore

log = logging.getLogger("wayfinder")

ROLES = ("view", "edit")


class ShareDenied(Exception):
    """The shared project does not allow this."""


class SharedStore:
    def __init__(self, store: MetaStore, project_id: int, role: str,
                 info: dict[str, Any] | None = None) -> None:
        self._store = store
        self.project_id = project_id
        self.role = role
        self.info = info or {}

    @property
    def owner_store(self) -> MetaStore:
        return self._store

    def __getattr__(self, name: str) -> Any:
        raise ShareDenied("This is not available in a dashboard shared with you")

    # Checks

    def _datasets(self) -> list[str]:
        p = self._store.get_project(self.project_id)
        return p["dataset_ids"] if p else []

    def _dataset(self, dataset_id: str) -> None:
        if dataset_id not in self._datasets():
            raise ShareDenied("This data set is not in the dashboard shared with you")

    def _project(self, project_id: int) -> None:
        if project_id != self.project_id:
            raise ShareDenied("This dashboard is not shared with you")

    def _owned(self, row: dict[str, Any] | None) -> dict[str, Any] | None:
        if row is not None and row.get("project_id") != self.project_id:
            return None  # treated as not found
        return row

    def _edit(self) -> None:
        if self.role != "edit":
            raise ShareDenied("You can view this dashboard but not change it")

    # Data sets: read only

    def get_dataset(self, dataset_id: str) -> dict[str, Any] | None:
        return self._store.get_dataset(dataset_id) if dataset_id in self._datasets() else None

    def list_datasets(self) -> list[dict[str, Any]]:
        ids = set(self._datasets())
        return [d for d in self._store.list_datasets() if d["id"] in ids]

    def get_profiles(self, dataset_id: str) -> list[dict[str, Any]]:
        self._dataset(dataset_id)
        return self._store.get_profiles(dataset_id)

    def get_tags(self, dataset_id: str) -> list[str]:
        self._dataset(dataset_id)
        return self._store.get_tags(dataset_id)

    def get_prefs(self, dataset_id: str) -> dict[str, dict[str, bool]]:
        self._dataset(dataset_id)
        return self._store.get_prefs(dataset_id)

    def list_charts(self, dataset_id: str) -> list[dict[str, Any]]:
        self._dataset(dataset_id)
        return self._store.list_charts(dataset_id)

    def projects_for_dataset(self, dataset_id: str) -> list[dict[str, Any]]:
        return [p for p in self._store.projects_for_dataset(dataset_id) if p["id"] == self.project_id]

    def record_view(self, dataset_id: str) -> None:
        pass  # view counts are the owner's

    # The project

    def list_projects(self) -> list[dict[str, Any]]:
        return [p for p in self._store.list_projects() if p["id"] == self.project_id]

    def get_project(self, project_id: int) -> dict[str, Any] | None:
        return self._store.get_project(project_id) if project_id == self.project_id else None

    def record_project_view(self, project_id: int) -> None:
        pass

    def touch_project(self, project_id: int) -> None:
        self._project(project_id)
        self._store.touch_project(project_id)

    # Pages

    def list_pages(self, project_id: int) -> list[dict[str, Any]]:
        self._project(project_id)
        return self._store.list_pages(project_id)

    def get_page(self, page_id: int) -> dict[str, Any] | None:
        return self._owned(self._store.get_page(page_id))

    def create_page(self, project_id: int, *args: Any, **kwargs: Any) -> int:
        self._project(project_id)
        self._edit()
        return self._store.create_page(project_id, *args, **kwargs)

    def update_page(self, page_id: int, **fields: Any) -> None:
        if not self.get_page(page_id):
            raise ShareDenied("This page is not in the dashboard shared with you")
        self._edit()
        self._store.update_page(page_id, **fields)

    def delete_page(self, page_id: int) -> None:
        if not self.get_page(page_id):
            raise ShareDenied("This page is not in the dashboard shared with you")
        self._edit()
        self._store.delete_page(page_id)

    # Bookmarks, snapshots and galleries

    def list_bookmarks(self, project_id: int) -> list[dict[str, Any]]:
        self._project(project_id)
        return self._store.list_bookmarks(project_id)

    def get_bookmark(self, bookmark_id: int) -> dict[str, Any] | None:
        return self._owned(self._store.get_bookmark(bookmark_id))

    def add_bookmark(self, project_id: int, *args: Any, **kwargs: Any) -> int:
        self._project(project_id)
        self._edit()
        return self._store.add_bookmark(project_id, *args, **kwargs)

    def delete_bookmark(self, bookmark_id: int) -> None:
        if self.get_bookmark(bookmark_id):
            self._edit()
            self._store.delete_bookmark(bookmark_id)

    def list_snapshots(self, project_id: int) -> list[dict[str, Any]]:
        self._project(project_id)
        return self._store.list_snapshots(project_id)

    def get_snapshot(self, snapshot_id: int, image: bool = False) -> dict[str, Any] | None:
        return self._owned(self._store.get_snapshot(snapshot_id, image=image))

    def add_snapshot(self, project_id: int, *args: Any, **kwargs: Any) -> int:
        self._project(project_id)
        self._edit()
        return self._store.add_snapshot(project_id, *args, **kwargs)

    def update_snapshot(self, snapshot_id: int, **fields: Any) -> None:
        if self.get_snapshot(snapshot_id):
            self._edit()
            self._store.update_snapshot(snapshot_id, **fields)

    def delete_snapshot(self, snapshot_id: int) -> None:
        if self.get_snapshot(snapshot_id):
            self._edit()
            self._store.delete_snapshot(snapshot_id)

    def list_galleries(self, project_id: int) -> list[dict[str, Any]]:
        self._project(project_id)
        return self._store.list_galleries(project_id)

    def get_gallery(self, gallery_id: int) -> dict[str, Any] | None:
        return self._owned(self._store.get_gallery(gallery_id))

    def add_gallery(self, project_id: int, *args: Any, **kwargs: Any) -> int:
        self._project(project_id)
        self._edit()
        return self._store.add_gallery(project_id, *args, **kwargs)

    def update_gallery(self, gallery_id: int, **fields: Any) -> None:
        if self.get_gallery(gallery_id):
            self._edit()
            self._store.update_gallery(gallery_id, **fields)

    def delete_gallery(self, gallery_id: int) -> None:
        if self.get_gallery(gallery_id):
            self._edit()
            self._store.delete_gallery(gallery_id)


# Access to the data behind a shared project

def source_of(ds: dict[str, Any]) -> str:
    """The table or file a data set reads: what the recipient must already be able to read."""
    return ds.get("source_uri") or ds["id"]


def check_source_access(wh: Any, ds: dict[str, Any]) -> str | None:
    """Return a reason if the recipient's warehouse cannot read the data set's source, else None."""
    from google.api_core import exceptions as gex

    source = source_of(ds)
    try:
        if source.startswith("gs://"):
            if hasattr(wh, "can_read_uri"):
                wh.can_read_uri(source.split(",")[0].strip())
        elif hasattr(wh, "get_table"):
            wh.get_table(ds["id"])
    except (gex.Forbidden, gex.NotFound, gex.Unauthorized):
        return f"they cannot read {source}"
    except Exception as exc:  # noqa: BLE001 - report, do not crash the share
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status in (401, 403, 404):
            return f"they cannot read {source}"
        raise
    return None


def grant_sample_read(system: Any, table_id: str, email: str) -> None:
    """Give one user read access to one sample table, with Wayfinder's service account."""
    policy = system.get_iam_policy(table_id)
    member = f"user:{email}"
    for b in policy.bindings:
        if b["role"] == "roles/bigquery.dataViewer":
            if member in b["members"]:
                return
            b["members"] = set(b["members"]) | {member}
            break
    else:
        policy.bindings.append({"role": "roles/bigquery.dataViewer", "members": {member}})
    system.set_iam_policy(table_id, policy)


def revoke_sample_read(system: Any, table_id: str, email: str) -> None:
    policy = system.get_iam_policy(table_id)
    member = f"user:{email}"
    changed = False
    for b in policy.bindings:
        if b["role"] == "roles/bigquery.dataViewer" and member in b["members"]:
            b["members"] = set(b["members"]) - {member}
            changed = True
    if changed:
        policy.bindings = [b for b in policy.bindings if b["members"]]
        system.set_iam_policy(table_id, policy)
