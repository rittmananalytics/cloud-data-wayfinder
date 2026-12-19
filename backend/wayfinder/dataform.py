"""Run Transform scripts through Dataform.

Wayfinder keeps its own Dataform repository (no Git remote) with one
workspace. "Create data set" writes a SQLX file into the workspace, compiles
the workspace with the data set's BigQuery location, and starts a workflow
invocation for that one action.
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from typing import Any, Callable, Protocol

log = logging.getLogger("wayfinder.dataform")
# New repositories and workspaces can take a few seconds before other calls find them.
READY_WAIT_SECONDS = 60

WORKSPACE = "wayfinder"
CORE_VERSION = "3.0.0"


class DataformError(RuntimeError):
    pass


def _step(stage: str, fn: Callable[[], Any], retry_not_found: bool = False) -> Any:
    """Run one Dataform call. Names the stage in any error, and retries
    "not found" for resources that were just created."""
    from google.api_core import exceptions

    deadline = time.monotonic() + (READY_WAIT_SECONDS if retry_not_found else 0)
    delay = 1.0
    while True:
        try:
            return fn()
        except exceptions.NotFound as exc:
            if time.monotonic() < deadline:
                time.sleep(delay)
                delay = min(delay * 2, 8)
                continue
            log.exception("Dataform %s failed", stage)
            raise DataformError(f"Dataform {stage}: {exc}") from exc
        except exceptions.GoogleAPICallError as exc:
            log.exception("Dataform %s failed", stage)
            raise DataformError(f"Dataform {stage}: {exc}") from exc


@dataclass
class RunStatus:
    state: str      # running, succeeded, failed, cancelled
    error: str = ""


class DataformRunner(Protocol):
    def start(self, path: str, contents: str, project: str, location: str,
              schema: str, name: str) -> str:
        """Write the file, compile and start a run. Returns the invocation name."""
        ...

    def status(self, invocation: str) -> RunStatus: ...


def workflow_settings(project: str, location: str, schema: str) -> str:
    return (
        f"defaultProject: {project}\n"
        f"defaultLocation: {location}\n"
        f"defaultDataset: {schema}\n"
        f"dataformCoreVersion: {CORE_VERSION}\n"
    )


class GoogleDataformRunner:
    def __init__(self, project: str, region: str, repository: str, service_account: str) -> None:
        if not service_account:
            raise DataformError(
                "Set WAYFINDER_DATAFORM_SERVICE_ACCOUNT to the service account Dataform runs as")
        from google.cloud import dataform_v1

        self.df = dataform_v1
        self.client = dataform_v1.DataformClient()
        self.project = project
        self.service_account = service_account
        self.repo = self.client.repository_path(project, region, repository)
        self.region = region
        self.repository = repository
        self._ready = False

    def _ensure(self) -> str:
        from google.api_core import exceptions

        ws = self.client.workspace_path(self.project, self.region, self.repository, WORKSPACE)
        if self._ready:
            return ws
        try:
            self.client.get_repository(name=self.repo)
        except exceptions.NotFound:
            log.info("Creating Dataform repository %s", self.repo)
            _step("create repository", lambda: self.client.create_repository(
                parent=f"projects/{self.project}/locations/{self.region}",
                repository=self.df.Repository(
                    display_name="Wayfinder", service_account=self.service_account),
                repository_id=self.repository,
            ))
            _step("wait for repository", lambda: self.client.get_repository(name=self.repo),
                  retry_not_found=True)
        except exceptions.GoogleAPICallError as exc:
            raise DataformError(f"Dataform get repository {self.repo}: {exc}") from exc
        try:
            self.client.get_workspace(name=ws)
        except exceptions.NotFound:
            log.info("Creating Dataform workspace %s", ws)
            _step("create workspace", lambda: self.client.create_workspace(
                parent=self.repo, workspace=self.df.Workspace(), workspace_id=WORKSPACE),
                retry_not_found=True)
            _step("wait for workspace", lambda: self.client.get_workspace(name=ws),
                  retry_not_found=True)
        self._ready = True
        return ws

    def start(self, path: str, contents: str, project: str, location: str,
              schema: str, name: str) -> str:
        ws = self._ensure()
        _step("write workflow_settings.yaml", lambda: self.client.write_file(request=self.df.WriteFileRequest(
            workspace=ws, path="workflow_settings.yaml",
            contents=workflow_settings(project, location, schema).encode())), retry_not_found=True)
        _step(f"write {path}", lambda: self.client.write_file(request=self.df.WriteFileRequest(
            workspace=ws, path=path, contents=contents.encode())), retry_not_found=True)
        result = _step("compile", lambda: self.client.create_compilation_result(
            parent=self.repo,
            compilation_result=self.df.CompilationResult(
                workspace=ws,
                code_compilation_config=self.df.CodeCompilationConfig(
                    default_database=project, default_location=location, default_schema=schema),
            ),
        ))
        if result.compilation_errors:
            errors = "; ".join(f"{e.path}: {e.message}" for e in result.compilation_errors)
            raise DataformError(f"Dataform could not compile the script: {errors}")
        invocation = _step("start run", lambda: self.client.create_workflow_invocation(
            parent=self.repo,
            workflow_invocation=self.df.WorkflowInvocation(
                compilation_result=result.name,
                invocation_config=self.df.InvocationConfig(
                    included_targets=[self.df.Target(database=project, schema=schema, name=name)],
                    service_account=self.service_account,
                ),
            ),
        ))
        return invocation.name

    def status(self, invocation: str) -> RunStatus: ...


def workflow_settings(project: str, location: str, schema: str) -> str:
    return (
        f"defaultProject: {project}\n"
        f"defaultLocation: {location}\n"
        f"defaultDataset: {schema}\n"
        f"dataformCoreVersion: {CORE_VERSION}\n"
    )


class GoogleDataformRunner:
    def __init__(self, project: str, region: str, repository: str, service_account: str) -> None:
        if not service_account:
            raise DataformError(
                "Set WAYFINDER_DATAFORM_SERVICE_ACCOUNT to the service account Dataform runs as")
        from google.cloud import dataform_v1

        self.df = dataform_v1
        self.client = dataform_v1.DataformClient()
        self.project = project
        self.service_account = service_account
        self.repo = self.client.repository_path(project, region, repository)
        self.region = region
        self.repository = repository
        self._ready = False

    def _ensure(self) -> str:
        from google.api_core import exceptions

        ws = self.client.workspace_path(self.project, self.region, self.repository, WORKSPACE)
        if self._ready:
            return ws
        try:
            self.client.get_repository(name=self.repo)
        except exceptions.NotFound:
            self.client.create_repository(
                parent=f"projects/{self.project}/locations/{self.region}",
                repository=self.df.Repository(
                    display_name="Wayfinder", service_account=self.service_account),
                repository_id=self.repository,
            )
        try:
            self.client.get_workspace(name=ws)
        except exceptions.NotFound:
            self.client.create_workspace(parent=self.repo, workspace=self.df.Workspace(),
                                         workspace_id=WORKSPACE)
        self._ready = True
        return ws

    def start(self, path: str, contents: str, project: str, location: str,
              schema: str, name: str) -> str:
        ws = self._ensure()
        self.client.write_file(request=self.df.WriteFileRequest(
            workspace=ws, path="workflow_settings.yaml",
            contents=workflow_settings(project, location, schema).encode()))
        self.client.write_file(request=self.df.WriteFileRequest(
            workspace=ws, path=path, contents=contents.encode()))
        result = self.client.create_compilation_result(
            parent=self.repo,
            compilation_result=self.df.CompilationResult(
                workspace=ws,
                code_compilation_config=self.df.CodeCompilationConfig(
                    default_database=project, default_location=location, default_schema=schema),
            ),
        )
        if result.compilation_errors:
            errors = "; ".join(f"{e.path}: {e.message}" for e in result.compilation_errors)
            raise DataformError(f"Dataform could not compile the script: {errors}")
        invocation = self.client.create_workflow_invocation(
            parent=self.repo,
            workflow_invocation=self.df.WorkflowInvocation(
                compilation_result=result.name,
                invocation_config=self.df.InvocationConfig(
                    included_targets=[self.df.Target(database=project, schema=schema, name=name)],
                    service_account=self.service_account,
                ),
            ),
        )
        return invocation.name

    def status(self, invocation: str) -> RunStatus:
        inv = _step("get run", lambda: self.client.get_workflow_invocation(name=invocation),
                    retry_not_found=True)
        state = self.df.WorkflowInvocation.State(inv.state).name
        if state in ("RUNNING", "CANCELING", "STATE_UNSPECIFIED"):
            return RunStatus("running")
        if state == "SUCCEEDED":
            return RunStatus("succeeded")
        if state == "CANCELLED":
            return RunStatus("cancelled")
        error = ""
        try:
            for a in self.client.query_workflow_invocation_actions(
                    request=self.df.QueryWorkflowInvocationActionsRequest(name=invocation)):
                if a.failure_reason:
                    error = a.failure_reason
                    break
        except Exception:  # noqa: BLE001 - the state is still reported without details
            pass
        return RunStatus("failed", error or "The Dataform run failed")
