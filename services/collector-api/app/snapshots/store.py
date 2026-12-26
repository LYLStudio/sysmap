from uuid import uuid4

from app.model.topology import SnapshotRecord, TopologySnapshot


class SnapshotStore:
    def __init__(self) -> None:
        self._snapshots: dict[str, tuple[str, TopologySnapshot]] = {}

    def add(self, snapshot: TopologySnapshot, file_name: str) -> str:
        snapshot_id = str(uuid4())
        self._snapshots[snapshot_id] = (file_name, snapshot)
        return snapshot_id

    def get(self, snapshot_id: str) -> TopologySnapshot | None:
        stored = self._snapshots.get(snapshot_id)
        return stored[1] if stored else None

    def list(self) -> list[SnapshotRecord]:
        return [
            SnapshotRecord(
                id=snapshot_id,
                file_name=file_name,
                host=snapshot.host,
                captured_at=snapshot.captured_at,
                process_count=sum(node.type == "process" for node in snapshot.nodes),
                status="valid",
            )
            for snapshot_id, (file_name, snapshot) in self._snapshots.items()
        ]
