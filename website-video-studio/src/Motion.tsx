import type {CSSProperties, ReactNode} from 'react';
import {AbsoluteFill, Easing, Img, OffthreadVideo, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import type {Project, Scene} from '../storyboard';

type Brand = Project['brand'];
type Camera = NonNullable<Scene['camera']>;
type Pointer = NonNullable<Scene['pointer']>;

const easing = {
  linear: Easing.linear,
  smooth: Easing.inOut(Easing.cubic),
  cinematic: Easing.bezier(0.22, 1, 0.36, 1),
} satisfies Record<Camera['ease'], (progress: number) => number>;

const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
const easeOut = Easing.out(Easing.cubic);

export function useSpringEntrance(delay = 0, intensity = 1) {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const progress = Math.min(1, spring({
    frame: Math.max(0, frame - delay),
    fps,
    config: {damping: 24, stiffness: 110, mass: 0.85},
  }));
  return {
    progress,
    opacity: interpolate(frame, [delay, delay + 18], [0, 1], clamp),
    y: (1 - progress) * 38 * intensity,
  };
}

export function cameraTransform(frame: number, duration: number, camera: Scene['camera'], intensity: number) {
  if (!camera) return 'none';
  const progress = easing[camera.ease](interpolate(frame, [0, Math.max(1, duration - 1)], [0, 1], clamp));
  const [x, y, scale] = camera.from.map((start, index) => start + (camera.to[index] - start) * progress);
  return 'translate3d(' + x * intensity + 'px,' + y * intensity + 'px,0) scale(' + (1 + (scale - 1) * intensity) + ')';
}

function Reveal({children, delay = 0, intensity = 1}: {children: ReactNode; delay?: number; intensity?: number}) {
  const {progress, opacity, y} = useSpringEntrance(delay, intensity);
  return <span style={{display: 'block', overflow: 'hidden', paddingBottom: 10, marginBottom: -10}}>
    <span style={{
      display: 'block',
      opacity,
      transform: 'translateY(' + y + 'px)',
      clipPath: 'inset(0 0 ' + ((1 - progress) * 68 * intensity) + '% 0)',
      filter: progress < 0.78 && intensity > 0 ? 'blur(' + ((1 - progress) * 2 * intensity) + 'px)' : undefined,
    }}>{children}</span>
  </span>;
}

function Ambient({brand, intensity}: {brand: Brand; intensity: number}) {
  const frame = useCurrentFrame();
  const drift = Math.sin(frame / 150) * 45 * intensity;
  return <AbsoluteFill style={{backgroundColor: brand.navy}}>
    <div style={{
      position: 'absolute', inset: '-52px',
      transform: 'translate3d(' + drift + 'px,0,0)',
      backgroundImage:
      'radial-gradient(ellipse at 72% 42%, ' + brand.honey + '18 0%, transparent 42%), ' +
      'radial-gradient(ellipse at 92% 110%, #7974cf2b 0%, transparent 50%), ' +
      'linear-gradient(139deg, #ffffff06 0%, transparent 42%)',
    }}/>
    <div style={{
      position: 'absolute', inset: '62px 66px', border: '1px solid #ffffff12',
      borderRadius: 24, pointerEvents: 'none',
    }}/>
  </AbsoluteFill>;
}

function SceneHeader({scene, project, centered = false}: {scene: Scene; project: Project; centered?: boolean}) {
  const {brand, intensity} = project;
  const headlineSize = centered ? (scene.title.length > 44 ? 104 : 135) : (scene.title.length > 36 ? 70 : 84);
  const title = scene.title.split('\n');
  return <div style={{
    width: centered ? 1300 : 502,
    textAlign: centered ? 'center' : 'left',
  }}>
    <Reveal intensity={intensity}>
      <span style={{
        display: 'block',
        color: brand.honey, fontFamily: brand.bodyFont, fontSize: 22,
        fontWeight: 700, letterSpacing: 4.6, textTransform: 'uppercase',
      }}>{scene.eyebrow}</span>
    </Reveal>
    <h1 style={{
      margin: centered ? '30px 0 0' : '27px 0 0', fontFamily: brand.displayFont,
      fontWeight: 500, fontSize: headlineSize, lineHeight: centered ? 1.02 : 1.04,
      letterSpacing: centered ? '-0.068em' : '-0.06em', color: brand.paper, textWrap: 'balance',
    }}>
      {title.map((line, index) => <Reveal key={index} delay={9 + index * 7} intensity={intensity}>{line}</Reveal>)}
    </h1>
    {scene.description ? <Reveal delay={26} intensity={intensity}>
      <span style={{
        display: 'block',
        margin: centered ? '29px auto 0' : '27px 0 0',
        maxWidth: centered ? 900 : 450, color: brand.paper + 'b8',
        fontFamily: brand.bodyFont, fontSize: 29, lineHeight: 1.48, letterSpacing: '-0.018em',
        textWrap: 'pretty',
      }}>{scene.description}</span>
    </Reveal> : null}
  </div>;
}

function Cursor({pointer, brand, intensity}: {pointer: Pointer; brand: Brand; intensity: number}) {
  const frame = useCurrentFrame();
  const start = Math.max(0, pointer.clickFrame - 65);
  const travel = interpolate(frame, [start, Math.max(start + 1, pointer.clickFrame)], [0, 1], {...clamp, easing: easing.cinematic});
  const x = interpolate(travel, [0, 1], [pointer.from[0], pointer.to[0]]);
  const y = interpolate(travel, [0, 1], [pointer.from[1], pointer.to[1]]);
  const elapsed = frame - pointer.clickFrame;
  const ripple = interpolate(elapsed, [0, 27], [0.25, 1.7], {...clamp, easing: easeOut});
  const opacity = interpolate(frame, [start, start + 9], [0, 1], clamp)
    * interpolate(elapsed, [36, 55], [1, 0], clamp);
  const press = interpolate(elapsed, [0, 4, 12], [1, 0.86, 1], clamp);
  const arrow = 'polygon(0 0, 80% 55%, 49% 62%, 66% 91%, 50% 100%, 34% 69%, 11% 89%)';
  return <div style={{
    position: 'absolute', left: x * 100 + '%', top: y * 100 + '%',
    width: 36, height: 43, opacity, pointerEvents: 'none',
  }}>
    {elapsed >= 0 && elapsed < 27 ? <div style={{
      position: 'absolute', left: -25, top: -25, width: 50, height: 50,
      border: '2px solid ' + brand.honey, borderRadius: '50%',
      transform: 'scale(' + (0.25 + (ripple - 0.25) * intensity) + ')',
      opacity: interpolate(elapsed, [0, 27], [0.9, 0], clamp),
    }}/> : null}
    <div style={{width: '100%', height: '100%', transform: 'scale(' + press + ')', transformOrigin: '0 0', filter: 'drop-shadow(0 3px 4px #0009)'}}>
      <div style={{position: 'absolute', inset: 0, clipPath: arrow, background: brand.ink}}/>
      <div style={{position: 'absolute', inset: '3px 3px 5px 3px', clipPath: arrow, background: brand.paper}}/>
    </div>
  </div>;
}

function BrowserCapture({scene, project, hero = false}: {scene: Scene; project: Project; hero?: boolean}) {
  const frame = useCurrentFrame();
  const {brand, intensity} = project;
  const entrance = useSpringEntrance(hero ? 31 : 8, intensity);
  if (!scene.asset) return null;
  const camera = cameraTransform(frame, scene.frames, scene.camera, intensity);
  const freezeTilt = (1 - entrance.progress) * intensity;
  return <div style={{
    position: 'absolute', left: hero ? 351 : 626, right: hero ? 351 : 100, top: hero ? 552 : 189, height: 706,
    perspective: 2400, opacity: entrance.opacity,
  }}>
    <div style={{
      overflow: 'hidden', height: '100%', borderRadius: 23,
      background: brand.ink, border: '1px solid #ffffff45',
      boxShadow: '0 38px 110px #0008, 0 1px 0 #ffffff30 inset',
      transform: 'translateY(' + entrance.y + 'px) rotateX(' + 6 * freezeTilt + 'deg) rotateY(' + -7 * freezeTilt + 'deg)',
    }}>
      <div style={{
        height: 40, padding: '0 18px', display: 'flex', alignItems: 'center', gap: 8,
        borderBottom: '1px solid #ffffff30', background: '#ffffff0c',
      }}>
        {[0.84, 0.50, 0.28].map((opacity) => <span key={opacity} style={{
          width: 8, height: 8, borderRadius: '50%', background: brand.paper, opacity,
        }}/>)}
        <span style={{height: 11, borderRadius: 8, width: '22%', background: '#ffffff18', position: 'absolute', left: '39%'}}/>
      </div>
      <div style={{overflow: 'hidden', background: brand.paper, height: 'calc(100% - 40px)'}}>
        <div style={{position: 'relative', height: '100%', transform: camera, transformOrigin: '50% 50%'}}>
          {scene.media === 'video'
            ? <OffthreadVideo src={staticFile(scene.asset)} startFrom={scene.startFrom ?? 0} muted toneMapped={false} style={{width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top'}}/>
            : <Img src={staticFile(scene.asset)} style={{width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top'}}/>}
          {scene.pointer ? <Cursor pointer={scene.pointer} brand={brand} intensity={intensity}/> : null}
        </div>
      </div>
    </div>
  </div>;
}

function Device({asset, delay, project, style, radius, width, height}: {
  asset: string; delay: number; project: Project; style: CSSProperties; radius: number; width: number; height: number;
}) {
  const frame = useCurrentFrame();
  const {brand, intensity} = project;
  const entrance = useSpringEntrance(delay, intensity);
  const drift = Math.sin((frame - delay) / 120) * 7 * intensity;
  return <div style={{
    position: 'absolute', width, height, borderRadius: radius, ...style,
    boxSizing: 'border-box', padding: 7, border: '1px solid #ffffff59',
    background: brand.ink, boxShadow: '0 35px 95px #0009, 0 0 0 1px #0004',
    opacity: entrance.opacity,
    transform: 'translate3d(' + ((1 - entrance.progress) * 38 * intensity) + 'px,' + (entrance.y + drift)
      + 'px,0) rotateY(' + ((1 - entrance.progress) * 13 * intensity) + 'deg)',
  }}>
    <Img src={staticFile(asset)} style={{
      display: 'block', width: '100%', height: '100%', borderRadius: radius - 8,
      objectFit: 'cover', objectPosition: 'top', background: brand.paper,
    }}/>
  </div>;
}

function DeviceAssembly({scene, project}: {scene: Scene; project: Project}) {
  const devices = scene.devices;
  if (!devices) return null;
  return <div style={{position: 'absolute', inset: 0, perspective: 2000}}>
    <Device asset={devices.desktop} delay={8} project={project} width={862} height={492} radius={24} style={{left: 583, top: 224}}/>
    <Device asset={devices.tablet} delay={22} project={project} width={375} height={482} radius={26} style={{left: 1317, top: 315}}/>
    <Device asset={devices.mobile} delay={38} project={project} width={220} height={441} radius={30} style={{left: 1590, top: 478}}/>
  </div>;
}

type Metric = NonNullable<Scene['metrics']>[number];

function MetricRow({metric, maximum, delay, project}: {
  metric: Metric; maximum?: number; delay: number; project: Project;
}) {
  const {progress, opacity, y} = useSpringEntrance(delay, project.intensity);
  const {brand} = project;
  const formattedValue = metric.value.toLocaleString('en-US');
  if (maximum === undefined) {
    return <div style={{
      display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 26,
      opacity, transform: 'translateY(' + y * 0.55 + 'px)', padding: '12px 0',
      borderBottom: '1px solid #ffffff24', color: brand.paper,
    }}>
      <span style={{fontSize: 27, lineHeight: 1.28}}>{metric.label}</span>
      <span style={{fontSize: 50, fontWeight: 650, color: brand.honey, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums'}}>
        {formattedValue}
        {metric.unit ? <span style={{fontSize: 22, marginLeft: 8}}>{metric.unit}</span> : null}
      </span>
    </div>;
  }
  return <div style={{opacity, transform: 'translateY(' + y * 0.35 + 'px)'}}>
    <div style={{display: 'flex', justifyContent: 'space-between', color: brand.paper, fontSize: 26, fontWeight: 600}}>
      <span>{metric.label}</span>
      <span style={{fontVariantNumeric: 'tabular-nums'}}>{formattedValue} {metric.unit}</span>
    </div>
    <div style={{height: 7, borderRadius: 6, marginTop: 12, background: '#ffffff19'}}>
      <div style={{height: '100%', width: (metric.value / maximum) * 100 + '%', transformOrigin: 'left',
        transform: 'scaleX(' + progress + ')', borderRadius: 6, background: brand.honey}}/>
    </div>
  </div>;
}

function InsightCards({scene, project}: {scene: Scene; project: Project}) {
  const {brand, intensity} = project;
  const entrance = useSpringEntrance(13, intensity);
  const notification = useSpringEntrance(44, intensity);
  const metrics = scene.metrics ?? [];
  const commonUnit = metrics[0]?.unit;
  const comparable = metrics.length > 1 && Boolean(commonUnit)
    && metrics.every((metric) => metric.visual === 'bar' && metric.unit === commonUnit);
  const maximum = comparable ? Math.max(1, ...metrics.map(({value}) => value)) : undefined;
  return <>
    {scene.asset && <div style={{
      position: 'absolute', top: 177, left: 755, width: 764, height: 520,
      borderRadius: 24, overflow: 'hidden', border: '1px solid #ffffff3a',
      boxShadow: '0 29px 75px #0007',
      opacity: entrance.opacity * 0.29,
      transform: 'translate3d(' + entrance.y + 'px,' + entrance.y * 0.35 + 'px,0) rotate(-3deg)',
    }}>
      <Img src={staticFile(scene.asset)} style={{width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top'}}/>
    </div>}
    <div style={{
    position: 'absolute', top: 232, right: 123, width: 837,
    fontFamily: brand.bodyFont, color: brand.paper,
  }}>
    {metrics.length ? <div style={{
      opacity: entrance.opacity, transform: 'translateY(' + entrance.y + 'px)',
      background: 'linear-gradient(135deg,#ffffff17,#ffffff08)', border: '1px solid #ffffff2f',
      borderRadius: 28, padding: '46px 52px', boxShadow: '0 29px 75px #0006',
      display: 'grid', gap: 30,
    }}>
      {metrics.map((metric, index) => <MetricRow key={index} metric={metric} maximum={maximum} delay={20 + index * 10} project={project}/>)}
    </div> : null}
    {scene.notification ? <div style={{
      padding: '25px 32px', margin: '30px 0 0 auto', width: 'max-content', maxWidth: '86%',
      background: brand.ink, color: brand.paper, border: '1px solid #ffffff33', borderRadius: 16,
      fontSize: 25, boxShadow: '0 22px 50px #0007', opacity: notification.opacity,
      transform: 'translateY(' + notification.y + 'px)',
    }}>{scene.notification}</div> : null}
    </div>
  </>;
}

function FeatureCallout({scene, project}: {scene: Scene; project: Project}) {
  const {brand, intensity} = project;
  const {opacity, y} = useSpringEntrance(38, intensity);
  if (!scene.caption) return null;
  return <div style={{
    position: 'absolute', left: 696, bottom: 113, maxWidth: 1095,
    borderLeft: '3px solid ' + brand.honey, background: brand.ink, color: brand.paper,
    borderRadius: '2px 11px 11px 2px', padding: '14px 21px', fontFamily: brand.bodyFont,
    fontSize: 23, lineHeight: 1.25, boxShadow: '0 15px 30px #0005',
    opacity, transform: 'translateY(' + y * 0.6 + 'px)',
  }}>{scene.caption}</div>;
}

export function SceneVisual({scene, project}: {scene: Scene; project: Project}) {
  const frame = useCurrentFrame();
  const centered = scene.kind === 'intro' || scene.kind === 'outro';
  const hero = scene.kind === 'intro' && Boolean(scene.asset);
  const opacity = interpolate(frame, [Math.max(0, scene.frames - 14), Math.max(1, scene.frames - 1)], [1, 0], clamp);
  return <AbsoluteFill style={{overflow: 'hidden'}}>
    <Ambient brand={project.brand} intensity={project.intensity}/>
    <AbsoluteFill style={{opacity}}>
      {centered ? <AbsoluteFill style={{display: 'grid', placeItems: hero ? 'start center' : 'center'}}>
        {hero ? <BrowserCapture scene={scene} project={project} hero/> : null}
        <div style={{marginTop: hero ? 123 : 0}}>
          <SceneHeader scene={scene} project={project} centered/>
        </div>
      </AbsoluteFill> : <>
        {scene.kind === 'devices' ? <DeviceAssembly scene={scene} project={project}/>
          : scene.kind === 'insights' ? <InsightCards scene={scene} project={project}/>
          : <BrowserCapture scene={scene} project={project}/>}
        <div style={{position: 'absolute', left: 114, top: 290}}>
          <SceneHeader scene={scene} project={project}/>
        </div>
        <FeatureCallout scene={scene} project={project}/>
      </>}
    </AbsoluteFill>
  </AbsoluteFill>;
}
