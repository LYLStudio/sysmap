from datetime import datetime
from enum import Enum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


def _to_camel(name: str) -> str:
    first, *rest = name.split("_")
    return first + "".join(part.capitalize() for part in rest)


class StrictModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        alias_generator=_to_camel,
        populate_by_name=True,
    )


class ProcessInfo(StrictModel):
    pid: int = Field(ge=1)
    parent_pid: int | None = Field(default=None, ge=0)
    name: str = Field(min_length=1)
    executable: str | None = None
    uid: int | None = Field(default=None, ge=0)
    username: str | None = None
    state: str | None = None


class NetworkEndpoint(StrictModel):
    id: str = Field(min_length=1)
    protocol: Literal["tcp", "udp", "unix"]
    local_address: str
    local_port: int | None = Field(default=None, ge=0, le=65535)
    remote_address: str | None = None
    remote_port: int | None = Field(default=None, ge=0, le=65535)
    state: str | None = None
    pid: int | None = Field(default=None, ge=1)


class TopologyNode(StrictModel):
    id: str = Field(min_length=1)
    type: Literal["process", "endpoint"]
    label: str = Field(min_length=1)
    process: ProcessInfo | None = None
    endpoint: NetworkEndpoint | None = None

    @model_validator(mode="after")
    def validate_payload(self) -> "TopologyNode":
        if self.type == "process" and (self.process is None or self.endpoint is not None):
            raise ValueError("process nodes must contain only a process payload")
        if self.type == "endpoint" and (self.endpoint is None or self.process is not None):
            raise ValueError("endpoint nodes must contain only an endpoint payload")
        return self


class TopologyEdge(StrictModel):
    id: str = Field(min_length=1)
    source: str = Field(min_length=1)
    target: str = Field(min_length=1)
    type: Literal["parent", "owns", "network"]


class TopologySnapshot(StrictModel):
    host: str = Field(min_length=1)
    captured_at: datetime
    nodes: list[TopologyNode]
    edges: list[TopologyEdge]

    @model_validator(mode="after")
    def validate_graph(self) -> "TopologySnapshot":
        node_ids = [node.id for node in self.nodes]
        if len(node_ids) != len(set(node_ids)):
            raise ValueError("node IDs must be unique")
        edge_ids = [edge.id for edge in self.edges]
        if len(edge_ids) != len(set(edge_ids)):
            raise ValueError("edge IDs must be unique")

        nodes = {node.id: node for node in self.nodes}
        for edge in self.edges:
            source, target = nodes.get(edge.source), nodes.get(edge.target)
            if source is None or target is None:
                raise ValueError("edge endpoints must reference existing nodes")
            valid_parent_edge = (
                edge.type == "parent"
                and source.type == "process"
                and target.type == "process"
            )
            valid_owns_edge = (
                edge.type == "owns"
                and source.type == "process"
                and target.type == "endpoint"
            )
            valid_network_edge = (
                edge.type == "network"
                and source.type == "process"
                and target.type == "process"
            )
            if not (valid_parent_edge or valid_owns_edge or valid_network_edge):
                raise ValueError("edge type must match its node types")
        return self


class TopologyResponse(TopologySnapshot):
    pass


class ProcessListResponse(StrictModel):
    processes: list[ProcessInfo]


class ProcessDetailResponse(StrictModel):
    process: ProcessInfo
    parents: list[ProcessInfo]
    children: list[ProcessInfo]
    endpoints: list[NetworkEndpoint]


class EndpointListResponse(StrictModel):
    endpoints: list[NetworkEndpoint]


class SnapshotImportRequest(StrictModel):
    snapshot: TopologySnapshot
    file_name: str = Field(default="topology-snapshot.json", min_length=1)


class SnapshotRecord(StrictModel):
    id: str
    file_name: str
    host: str
    captured_at: datetime
    process_count: int
    status: Literal["valid"]


class SnapshotListResponse(StrictModel):
    snapshots: list[SnapshotRecord]


class SnapshotImportResponse(StrictModel):
    snapshot_id: str
    nodes: list[TopologyNode]
    edges: list[TopologyEdge]


class HealthResponse(StrictModel):
    status: Literal["healthy", "unhealthy"]
    services: dict[str, bool]
    host: str


class ErrorCode(str, Enum):
    VALIDATION_ERROR = "VALIDATION_ERROR"
    BAD_REQUEST = "BAD_REQUEST"
    NOT_FOUND = "NOT_FOUND"
    CONFLICT = "CONFLICT"
    UNAUTHORIZED = "UNAUTHORIZED"
    FORBIDDEN = "FORBIDDEN"
    INTERNAL_ERROR = "INTERNAL_ERROR"


class ErrorDetail(StrictModel):
    code: ErrorCode
    message: str
    details: object | None = None


class ErrorResponse(StrictModel):
    error: ErrorDetail
