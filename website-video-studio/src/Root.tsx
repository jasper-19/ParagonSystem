import { Audio, Composition, Sequence, staticFile } from 'remotion';
import { SceneVisual } from './Motion';
import { format, parseProject, sequenceScenes, type Project } from '../storyboard';
import defaultProject from '../project.paragon.json';

export function ProductDemo({ project }: { project: Project }) {
  return (
    <div style={{ width: '100%', height: '100%', background: project.brand.navy }}>
      {project.music && <Audio src={staticFile(project.music.src)} volume={project.music.volume} />}
      {sequenceScenes(project.scenes).map(({ scene, from }) => (
        <Sequence key={scene.id} name={scene.id} from={from} durationInFrames={scene.frames}>
          <SceneVisual scene={scene} project={project} />
          {scene.audio && (
            <Sequence from={scene.audio.startFrame} layout="none">
              <Audio src={staticFile(scene.audio.src)} />
            </Sequence>
          )}
          {scene.effects?.map((sound, index) => (
            <Sequence key={index} from={sound.frame} layout="none">
              <Audio src={staticFile(sound.src)} volume={sound.volume} />
            </Sequence>
          ))}
        </Sequence>
      ))}
    </div>
  );
}

export function Root() {
  return (
    <Composition
      id="ProductDemo"
      component={ProductDemo}
      width={format.width}
      height={format.height}
      fps={format.fps}
      durationInFrames={format.frames}
      defaultProps={{ project: parseProject(defaultProject) }}
      calculateMetadata={({ props }) => ({ props: { project: parseProject(props.project) } })}
    />
  );
}
