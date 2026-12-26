import { Canvas } from '@react-three/fiber';
import { Line, OrbitControls } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Quaternion, Vector3 } from 'three';
import type { NetworkEndpoint } from '../types/topology';
import type { ProcessRecord, TopologyEdge } from '../types/topology';

type Point = [number, number, number];

interface TopologyGraphProps {
  processes: ProcessRecord[];
  edges: TopologyEdge[];
  endpoints: NetworkEndpoint[];
  selectedPid: number;
  centerPid?: number;
  onSelect: (pid: number) => void;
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
  positions: Map<number, Point>;
  endpointPositions: Map<string, Point>;
  processLabels: Map<number, HTMLButtonElement>;
  endpointLabels: Map<string, HTMLSpanElement>;
  visibleProcessLabels: Set<number>;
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
      const position = positions.get(process.pid);
      if (position) {
        project(
          processLabels.get(process.pid),
          position,
          -0.68,
          visibleProcessLabels.has(process.pid),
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
  onHover,
  onSelect,
}: {
  process: ProcessRecord;
  position: Point;
  selected: boolean;
  focused: boolean;
  onHover: (pid: number | null) => void;
  onSelect: () => void;
}): ReactNode {
  return (
    <group position={position}>
      <mesh
        onClick={(event) => { event.stopPropagation(); onSelect(); }}
        onPointerOver={() => onHover(process.pid)}
        onPointerOut={() => onHover(null)}
      >
        <icosahedronGeometry args={[selected ? 0.42 : 0.34, 1]} />
        <meshStandardMaterial
          color={selected || focused ? '#2dd4bf' : '#a5f3fc'}
          emissive={selected || focused ? '#0f766e' : '#0891b2'}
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
  selectedPid,
  centerPid = selectedPid,
  onSelect,
}: TopologyGraphProps): ReactNode {
  const processLabels = useRef(new Map<number, HTMLButtonElement>());
  const endpointLabels = useRef(new Map<string, HTMLSpanElement>());
  const [hoveredPid, setHoveredPid] = useState<number | null>(null);
  const positions = useMemo(() => {
    const map = new Map<number, Point>();
    const center = processes.find((process) => process.pid === centerPid)
      ?? processes.find((process) => process.parentPid === null)
      ?? processes[0];
    if (!center) return map;
    map.set(center.pid, [0, 1.25, 0]);
    const descendants = processes.filter((process) => process.pid !== center.pid);
    descendants.forEach((process, index) => {
      const angle = (index / Math.max(descendants.length, 1)) * Math.PI * 2;
      const radius = process.parentPid === center.pid ? 2.5 : 3.9;
      const level = process.parentPid === center.pid ? 0 : -0.75;
      map.set(process.pid, [Math.cos(angle) * radius, level + Math.sin(angle) * 0.9, 0]);
    });
    return map;
  }, [centerPid, processes]);
  const endpointPositions = useMemo(
    () => new Map(endpoints.map((endpoint, index) => [
      endpoint.id,
      [3.35, 1.25 - index * 0.68, -0.5] as Point,
    ])),
    [endpoints],
  );
  const visibleProcessLabels = useMemo(
    () => processes.length <= 14
      ? new Set(processes.map((process) => process.pid))
      : new Set([centerPid, selectedPid, hoveredPid].filter((pid): pid is number => pid !== null)),
    [centerPid, hoveredPid, processes, selectedPid],
  );
  const visibleEndpointLabels = useMemo(
    () => endpoints.length <= 14
      ? new Set(endpoints.map((endpoint) => endpoint.id))
      : new Set(endpoints
        .filter((endpoint) => endpoint.pid !== null && (
          endpoint.pid === centerPid
          || endpoint.pid === selectedPid
          || endpoint.pid === hoveredPid
        ))
        .map((endpoint) => endpoint.id)),
    [centerPid, endpoints, hoveredPid, selectedPid],
  );

  return (
    <div className="topology-canvas" aria-label="Interactive 3D process topology">
      <Canvas camera={{ position: [0, 0, 10], fov: 42 }} dpr={[1, 1.75]} gl={{ alpha: true }}>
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
        <OrbitControls enableDamping minDistance={6} maxDistance={17} />
        <gridHelper args={[11, 22, '#d8e5ed', '#e8eff4']} position={[0, -2.1, -1]} />
        {edges.map((edge) => {
          const start = positions.get(edge.sourcePid);
          const end = positions.get(edge.targetPid);
          if (!start || !end) return null;
          return (
            <group key={`${edge.sourcePid}-${edge.targetPid}-${edge.kind}`}>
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
          const processPosition = positions.get(endpoint.pid);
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
          const position = positions.get(process.pid);
          if (!position) return null;
          return (
            <ProcessNode
              key={process.pid}
              process={process}
              position={position}
              selected={selectedPid === process.pid}
              focused={centerPid === process.pid}
              onHover={setHoveredPid}
              onSelect={() => onSelect(process.pid)}
            />
          );
        })}
      </Canvas>
      <div className="topology-label-layer">
        {processes.map((process) => (
          <button
            key={process.pid}
            ref={(element) => {
              if (element) processLabels.current.set(process.pid, element);
              else processLabels.current.delete(process.pid);
            }}
            type="button"
            onClick={() => onSelect(process.pid)}
            onMouseEnter={() => setHoveredPid(process.pid)}
            onMouseLeave={() => setHoveredPid(null)}
            className={[
              'graph-label__button',
              selectedPid === process.pid && 'graph-label__button--selected',
              centerPid === process.pid && 'graph-label__button--focused',
            ].filter(Boolean).join(' ')}
          >
            <strong>{process.name}</strong><span>PID {process.pid}</span>
          </button>
        ))}
        {endpoints.filter((endpoint) => endpoint.pid !== null && positions.has(endpoint.pid)).map((endpoint) => (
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
      <span className="graph-hint">Drag to orbit · Scroll to zoom · Hover for labels · Select for details</span>
    </div>
  );
}
