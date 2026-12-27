import { Canvas } from '@react-three/fiber';
import { Line, OrbitControls } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Quaternion, Vector3 } from 'three';
import type { NetworkEndpoint } from '../types/topology';
import type { ProcessRecord, TopologyEdge } from '../types/topology';
import { layoutEndpointPositions, layoutTopology } from '../utils/topologyLayout';
import { processIdentity } from '../utils/fleetExplorer';

type Point = [number, number, number];

interface TopologyGraphProps {
  processes: ProcessRecord[];
  edges: TopologyEdge[];
  endpoints: NetworkEndpoint[];
  selectedProcessId: string;
  centerProcessId?: string;
  onSelect: (processId: string) => void;
}

function GraphLabelProjector({
  processes,
  endpoints,
  positions,
  endpointPositions,
  processLabels,
  endpointLabels,
  visibleProcessLabels,
  visibleEndpointLabels,
}: {
  processes: ProcessRecord[];
  endpoints: NetworkEndpoint[];
  positions: Map<string, Point>;
  endpointPositions: Map<string, Point>;
  processLabels: Map<string, HTMLButtonElement>;
  endpointLabels: Map<string, HTMLSpanElement>;
  visibleProcessLabels: Set<string>;
  visibleEndpointLabels: Set<string>;
}): null {
  const point = useRef(new Vector3());

  useFrame(({ camera, size }) => {
    const project = (
      element: HTMLElement | undefined,
      position: Point,
      yOffset: number,
      visible: boolean,
    ): void => {
      if (!element) return;
      point.current.set(position[0], position[1] + yOffset, position[2]).project(camera);
      element.style.left = `${(point.current.x + 1) * size.width / 2}px`;
      element.style.top = `${(1 - point.current.y) * size.height / 2}px`;
      element.style.visibility = visible && point.current.z >= -1 && point.current.z <= 1
        ? 'visible'
        : 'hidden';
    };

    for (const process of processes) {
      const id = processIdentity(process.hostId, process.pid);
      const position = positions.get(id);
      if (position) {
        project(
          processLabels.get(id),
          position,
          -0.68,
          visibleProcessLabels.has(id),
        );
      }
    }
    for (const endpoint of endpoints) {
      const position = endpointPositions.get(endpoint.id);
      if (position) {
        project(
          endpointLabels.get(endpoint.id),
          position,
          -0.4,
          visibleEndpointLabels.has(endpoint.id),
        );
      }
    }
  });

  return null;
}

function NetworkArrow({ start, end }: { start: Point; end: Point }): ReactNode {
  const { position, quaternion } = useMemo(() => {
    const from = new Vector3(...start);
    const to = new Vector3(...end);
    const direction = new Vector3().subVectors(to, from).normalize();
    return {
      position: from.lerp(to, 0.82),
      quaternion: new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction),
    };
  }, [end, start]);

  return (
    <mesh position={position} quaternion={quaternion}>
      <coneGeometry args={[0.13, 0.3, 8]} />
      <meshBasicMaterial color="#38bdf8" />
    </mesh>
  );
}

function ProcessNode({
  process,
  position,
  selected,
  focused,
  color,
  onHover,
  onSelect,
}: {
  process: ProcessRecord;
  position: Point;
  selected: boolean;
  focused: boolean;
  color: string;
  onHover: (processId: string | null) => void;
  onSelect: () => void;
}): ReactNode {
  const processId = processIdentity(process.hostId, process.pid);
  return (
    <group position={position}>
      <mesh
        onClick={(event) => { event.stopPropagation(); onSelect(); }}
        onPointerOver={() => onHover(processId)}
        onPointerOut={() => onHover(null)}
      >
        <icosahedronGeometry args={[selected ? 0.42 : 0.34, 1]} />
        <meshStandardMaterial
          color={selected || focused ? '#2dd4bf' : color}
          emissive={selected || focused ? '#0f766e' : color}
          emissiveIntensity={selected || focused ? 0.45 : 0.2}
          metalness={0.3}
          roughness={0.38}
        />
      </mesh>
      {(selected || focused) && (
        <mesh>
          <ringGeometry args={[0.48, 0.52, 32]} />
          <meshBasicMaterial color={selected ? '#38bdf8' : '#2dd4bf'} side={2} />
        </mesh>
      )}
    </group>
  );
}

export function TopologyGraph({
  processes,
  edges,
  endpoints,
  selectedProcessId,
  centerProcessId = selectedProcessId,
  onSelect,
}: TopologyGraphProps): ReactNode {
  const processLabels = useRef(new Map<string, HTMLButtonElement>());
  const endpointLabels = useRef(new Map<string, HTMLSpanElement>());
  const [hoveredProcessId, setHoveredProcessId] = useState<string | null>(null);
  const layout = useMemo(
    () => layoutTopology(processes, edges, centerProcessId),
    [centerProcessId, edges, processes],
  );
  const positions = layout.positions;
  const endpointPositions = useMemo(
    () => layoutEndpointPositions(endpoints, positions),
    [endpoints, positions],
  );
  const cameraDistance = Math.max(10, (layout.radius + 1) * 2.8);
  const visibleProcessLabels = useMemo(
    () => processes.length <= 14
      ? new Set(processes.map((process) => processIdentity(process.hostId, process.pid)))
      : new Set([centerProcessId, selectedProcessId, hoveredProcessId]
        .filter((id): id is string => id !== null)),
    [centerProcessId, hoveredProcessId, processes, selectedProcessId],
  );
  const visibleEndpointLabels = useMemo(
    () => endpoints.length <= 14
      ? new Set(endpoints.map((endpoint) => endpoint.id))
      : new Set(endpoints
        .filter((endpoint) => endpoint.pid !== null && (
          processIdentity(endpoint.hostId, endpoint.pid) === centerProcessId
          || processIdentity(endpoint.hostId, endpoint.pid) === selectedProcessId
          || processIdentity(endpoint.hostId, endpoint.pid) === hoveredProcessId
        ))
        .map((endpoint) => endpoint.id)),
    [centerProcessId, endpoints, hoveredProcessId, selectedProcessId],
  );
  const hostColors = useMemo(() => {
    const palette = ['#a5f3fc', '#fbbf24', '#c4b5fd', '#86efac', '#f9a8d4', '#fdba74'];
    const colors = new Map<string, string>();
    for (const process of processes) {
      const hostId = process.hostId ?? 'local';
      if (!colors.has(hostId)) colors.set(hostId, palette[colors.size % palette.length]);
    }
    return colors;
  }, [processes]);

  return (
    <div className="topology-canvas" aria-label="Interactive 3D process topology">
      <Canvas camera={{ position: [0, 0, cameraDistance], fov: 42 }} dpr={[1, 1.75]} gl={{ alpha: true }}>
        <GraphLabelProjector
          processes={processes}
          endpoints={endpoints}
          positions={positions}
          endpointPositions={endpointPositions}
          processLabels={processLabels.current}
          endpointLabels={endpointLabels.current}
          visibleProcessLabels={visibleProcessLabels}
          visibleEndpointLabels={visibleEndpointLabels}
        />
        <ambientLight intensity={1.4} />
        <pointLight position={[4, 6, 5]} intensity={22} color="#b8f1ff" />
        <pointLight position={[-4, -4, 3]} intensity={10} color="#72c9bd" />
        <OrbitControls enableDamping minDistance={3} maxDistance={cameraDistance * 2.5} />
        <gridHelper args={[11, 22, '#d8e5ed', '#e8eff4']} position={[0, -2.1, -1]} />
        {edges.map((edge) => {
          const start = positions.get(processIdentity(edge.sourceHostId, edge.sourcePid));
          const end = positions.get(processIdentity(edge.targetHostId, edge.targetPid));
          if (!start || !end) return null;
          return (
            <group key={edge.id ?? `${edge.sourceHostId}:${edge.sourcePid}-${edge.targetHostId}:${edge.targetPid}-${edge.kind}`}>
              <Line
                points={[start, end]}
                color={edge.kind === 'network' ? '#38bdf8' : '#9bb1c0'}
                lineWidth={edge.kind === 'network' ? 2 : 1.5}
                dashed={edge.kind === 'network'}
                dashSize={0.1}
                gapSize={0.08}
              />
              {edge.kind === 'network' && <NetworkArrow start={start} end={end} />}
            </group>
          );
        })}
        {endpoints.map((endpoint) => {
          if (endpoint.pid === null) return null;
          const processPosition = positions.get(processIdentity(endpoint.hostId, endpoint.pid));
          const endpointPosition = endpointPositions.get(endpoint.id);
          if (!processPosition || !endpointPosition) return null;
          return (
            <group key={endpoint.id}>
              <Line
                points={[processPosition, endpointPosition]}
                color="#38bdf8"
                lineWidth={1.5}
                dashed
                dashSize={0.1}
                gapSize={0.08}
              />
              <mesh position={endpointPosition}>
                <octahedronGeometry args={[0.2, 0]} />
                <meshStandardMaterial color="#38bdf8" emissive="#0284c7" emissiveIntensity={0.22} />
              </mesh>
            </group>
          );
        })}
        {processes.map((process) => {
          const processId = processIdentity(process.hostId, process.pid);
          const position = positions.get(processId);
          if (!position) return null;
          return (
            <ProcessNode
              key={processId}
              process={process}
              position={position}
              selected={selectedProcessId === processId}
              focused={centerProcessId === processId}
              color={hostColors.get(process.hostId ?? 'local') ?? '#a5f3fc'}
              onHover={setHoveredProcessId}
              onSelect={() => onSelect(processId)}
            />
          );
        })}
      </Canvas>
      <div className="topology-label-layer">
        {processes.map((process) => (
          <button
            key={processIdentity(process.hostId, process.pid)}
            ref={(element) => {
              const processId = processIdentity(process.hostId, process.pid);
              if (element) processLabels.current.set(processId, element);
              else processLabels.current.delete(processId);
            }}
            type="button"
            onClick={() => onSelect(processIdentity(process.hostId, process.pid))}
            onMouseEnter={() => setHoveredProcessId(processIdentity(process.hostId, process.pid))}
            onMouseLeave={() => setHoveredProcessId(null)}
            className={[
              'graph-label__button',
              selectedProcessId === processIdentity(process.hostId, process.pid)
                && 'graph-label__button--selected',
              centerProcessId === processIdentity(process.hostId, process.pid)
                && 'graph-label__button--focused',
            ].filter(Boolean).join(' ')}
          >
            <strong>{process.name}</strong>
            <span>{process.hostName ?? 'Local'} [{process.hostId ?? 'local'}] · PID {process.pid}</span>
          </button>
        ))}
        {endpoints.filter((endpoint) => endpoint.pid !== null
          && positions.has(processIdentity(endpoint.hostId, endpoint.pid))).map((endpoint) => (
          <span
            key={endpoint.id}
            ref={(element) => {
              if (element) endpointLabels.current.set(endpoint.id, element);
              else endpointLabels.current.delete(endpoint.id);
            }}
            className="graph-endpoint-label"
          >
            {endpoint.localAddress}
          </span>
        ))}
      </div>
      <span className="graph-hint">Color and label identify host · Drag to orbit · Scroll to zoom</span>
    </div>
  );
}
