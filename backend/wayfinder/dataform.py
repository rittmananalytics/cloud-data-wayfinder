"""Run Transform scripts through Dataform.

Wayfinder keeps its own Dataform repository (no Git remote) with one
workspace. "Create data set" writes a SQLX file into the workspace, compiles
the workspace with the data set's BigQuery location, and starts a workflow
invocation for that one action.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

WORKSPACE = "wayfinder"
CORE_VERSION = "3.0.0"


class DataformError(RuntimeError):
    pass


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
        inv = self.client.get_workflow_invocation(name=invocation)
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
