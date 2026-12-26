import { Canvas } from '@react-three/fiber';
import { Html, Line, OrbitControls } from '@react-three/drei';
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import type { NetworkEndpoint } from '../types/topology';
import type { ProcessRecord, TopologyEdge } from '../types/topology';

type Point = [number, number, number];

interface TopologyGraphProps {
  processes: ProcessRecord[];
  edges: TopologyEdge[];
  endpoints: NetworkEndpoint[];
  selectedPid: number;
  onSelect: (pid: number) => void;
}

function ProcessNode({
  process,
  position,
  selected,
  onSelect,
}: {
  process: ProcessRecord;
  position: Point;
  selected: boolean;
  onSelect: () => void;
}): ReactNode {
  return (
    <group position={position}>
      <mesh onClick={(event) => { event.stopPropagation(); onSelect(); }}>
        <icosahedronGeometry args={[selected ? 0.42 : 0.34, 1]} />
        <meshStandardMaterial
          color={selected ? '#0f766e' : '#d9f3f2'}
          emissive={selected ? '#0f766e' : '#164e63'}
          emissiveIntensity={selected ? 0.32 : 0.12}
          metalness={0.3}
          roughness={0.38}
        />
      </mesh>
      <Html center distanceFactor={9} position={[0, -0.68, 0]} className="graph-label">
        <button type="button" onClick={onSelect} className={selected ? 'graph-label__button graph-label__button--selected' : 'graph-label__button'}>
          <strong>{process.name}</strong><span>PID {process.pid}</span>
        </button>
      </Html>
      {selected && (
        <mesh>
          <ringGeometry args={[0.48, 0.52, 32]} />
          <meshBasicMaterial color="#38bdf8" side={2} />
        </mesh>
      )}
    </group>
  );
}

export function TopologyGraph({ processes, edges, endpoints, selectedPid, onSelect }: TopologyGraphProps): ReactNode {
  const positions = useMemo(() => {
    const map = new Map<number, Point>();
    const root = processes.find((process) => process.parentPid === null) ?? processes[0];
    if (!root) return map;
    map.set(root.pid, [0, 1.25, 0]);
    const descendants = processes.filter((process) => process.pid !== root.pid);
    descendants.forEach((process, index) => {
      const angle = (index / Math.max(descendants.length, 1)) * Math.PI * 2;
      const radius = process.parentPid === root.pid ? 2.5 : 3.9;
      const level = process.parentPid === root.pid ? 0 : -0.75;
      map.set(process.pid, [Math.cos(angle) * radius, level + Math.sin(angle) * 0.9, 0]);
    });
    return map;
  }, [processes]);

  return (
    <div className="topology-canvas" aria-label="Interactive 3D process topology">
      <Canvas camera={{ position: [0, 0, 10], fov: 42 }} dpr={[1, 1.75]}>
        <color attach="background" args={['#f8fbfd']} />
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
            <Line
              key={`${edge.sourcePid}-${edge.targetPid}-${edge.kind}`}
              points={[start, end]}
              color={edge.kind === 'network' ? '#38bdf8' : '#9bb1c0'}
              lineWidth={edge.kind === 'network' ? 2 : 1.5}
              dashed={edge.kind === 'network'}
              dashSize={0.1}
              gapSize={0.08}
            />
          );
        })}
        {endpoints.map((endpoint, index) => {
          if (endpoint.pid === null) return null;
          const processPosition = positions.get(endpoint.pid);
          if (!processPosition) return null;
          const endpointPosition: Point = [3.35, 1.25 - index * 0.68, -0.5];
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
              <Html center distanceFactor={9} position={[endpointPosition[0], endpointPosition[1] - 0.4, endpointPosition[2]]} className="graph-label">
                <span className="graph-endpoint-label">{endpoint.localAddress}</span>
              </Html>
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
              onSelect={() => onSelect(process.pid)}
            />
          );
        })}
      </Canvas>
      <span className="graph-hint">Drag to orbit · Scroll to zoom · Select a node for details</span>
    </div>
  );
}
