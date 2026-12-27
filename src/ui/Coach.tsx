import type { ReactNode } from 'react';
import type { Line, Pose } from '../domain/coach';
import type { IconName } from './Icon';

export const poseUrl = (pose: Pose): string => `${import.meta.env.BASE_URL}coach/${pose}.webp`;

/** El entrenador de cuerpo entero. Decorativo: lo que dice va siempre en texto. */
export function CoachFigure({ pose, size = 'md' }: { pose: Pose; size?: 'md' | 'lg' }) {
  return (
    <span className={`coach-fig ${size}`} aria-hidden="true">
      {/* La clave reinicia la animación de entrada al cambiar de pose. */}
      <img key={pose} className={pose} src={poseUrl(pose)} width={400} height={576} alt="" />
    </span>
  );
}

export function CoachFace({ pose }: { pose: Pose }) {
  return (
    <span className="coach-face" aria-hidden="true">
      <img key={pose} src={poseUrl(pose)} width={400} height={576} alt="" />
    </span>
  );
}

export function CoachBubble({ children, live = false }: { children: ReactNode; live?: boolean }) {
  return (
    <div className="coach-bubble" aria-live={live ? 'polite' : undefined}>
      {children}
    </div>
  );
}

/** Comentario de una línea, con la cara al lado. */
export function CoachLine({ line, name }: { line: Line; name: string }) {
  return (
    <div className="coach-line" role="status">
      <CoachFace pose={line.pose} />
      <p>
        <span className="sr-only">{name}: </span>
        {line.text}
      </p>
    </div>
  );
}

export const TONE_ICON: Record<'alert' | 'info' | 'good', IconName> = { alert: 'trend', info: 'info', good: 'check' };
