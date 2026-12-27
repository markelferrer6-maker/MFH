import { useState } from 'react';
import { answer, QUESTIONS, type CoachAction, type QuestionId, type Tip } from '../domain/coach';
import { GOALS, type Goal } from '../domain/program';
import { navigate } from '../lib/router';
import { CoachBubble, CoachFigure, TONE_ICON } from '../ui/Coach';
import { actionSheet } from '../ui/dialogs';
import { Icon } from '../ui/Icon';
import { Page } from '../ui/layout';
import { dismissTip, patchCoach, runCoachAction, useCoach } from './coachActions';

function Actions({ actions }: { actions: CoachAction[] }) {
  if (actions.length === 0) return null;
  return (
    <div className="chips">
      {actions.map((a, i) => (
        <button key={a.label} className={`btn sm${i === 0 ? ' soft' : ''}`} onClick={() => runCoachAction(a)}>
          {a.label}
        </button>
      ))}
    </div>
  );
}

/** El consejo más importante del día, en Inicio. */
export function CoachCard() {
  const coach = useCoach();
  if (!coach || coach.settings.hidden) return null;
  const { tips, settings, input } = coach;
  const [tip] = tips;
  if (!tip) return null;
  // La tarjeta de hoy ya tiene el botón para empezar: aquí no se repite.
  const { today } = input;
  const shown = today.kind === 'routine' ? today.routine.id : today.kind === 'rest' ? today.missed?.routine.id : undefined;
  const actions = tip.actions.filter((a) => a.kind !== 'start' || a.routineId !== shown).slice(0, 1);
  return (
    <section className="coach-card" aria-label={`Consejo de ${settings.name}`}>
      <button className="coach-open" onClick={() => navigate('/coach')} aria-label={`Hablar con ${settings.name}`}>
        <CoachFigure pose={tip.pose} />
      </button>
      <CoachBubble>
        <div className="row coach-head">
          <h2 className="grow">{tip.title}</h2>
          <button className="icon-btn" onClick={() => dismissTip(tip)} aria-label="Descartar consejo">
            <Icon name="close" size={18} />
          </button>
        </div>
        <p className="small">{tip.text}</p>
        <div className="chips">
          {actions.map((a) => (
            <button key={a.label} className="btn sm soft" onClick={() => runCoachAction(a)}>
              {a.label}
            </button>
          ))}
          <button className="btn sm ghost" onClick={() => navigate('/coach')}>
            {tips.length > 1 ? `Ver los ${tips.length}` : 'Preguntar'}
          </button>
        </div>
      </CoachBubble>
    </section>
  );
}

function TipCard({ tip }: { tip: Tip }) {
  return (
    <article className="card stack coach-tip">
      <div className="row coach-head">
        <span className={`tip-icon ${tip.tone}`}>
          <Icon name={TONE_ICON[tip.tone]} size={20} />
        </span>
        <h2 className="grow">{tip.title}</h2>
        <button className="icon-btn" onClick={() => dismissTip(tip)} aria-label={`Descartar: ${tip.title}`}>
          <Icon name="close" size={18} />
        </button>
      </div>
      <p>{tip.text}</p>
      {(tip.why || tip.source) && (
        <p className="small muted">
          {tip.why && (
            <>
              <b>Por qué:</b> {tip.why}
            </>
          )}
          {tip.source && <span className="tip-source">{tip.source}</span>}
        </p>
      )}
      <Actions actions={tip.actions} />
    </article>
  );
}

export function CoachScreen() {
  const coach = useCoach();
  const [question, setQuestion] = useState<QuestionId | null>(null);
  if (!coach) return <Page title="Entrenador" back="/">{null}</Page>;
  const { input, tips, settings } = coach;
  const reply = question ? answer(question, input) : null;

  const chooseGoal = async () => {
    const goal = await actionSheet<Goal>({
      title: 'Tu objetivo',
      actions: (Object.keys(GOALS) as Goal[]).map((id) => ({ id, label: GOALS[id].label, selected: id === settings.goal })),
    });
    if (goal) await patchCoach({ goal });
  };

  return (
    <Page title={settings.name} back="/">
      <div className="coach-stage">
        <CoachFigure pose={reply?.pose ?? tips[0]?.pose ?? 'hola'} size="lg" />
        <CoachBubble live>
          {reply ? (
            <div className="stack" key={question}>
              <p>{reply.text}</p>
              {reply.rows && (
                <dl className="coach-rows">
                  {reply.rows.map((r) => (
                    <div key={r.label}>
                      <dt>{r.label}</dt>
                      <dd className={r.good === undefined ? '' : r.good ? 'good' : 'low'}>
                        {r.good && <Icon name="check" size={14} />}
                        {r.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {reply.note && <p className="small muted">{reply.note}</p>}
              <Actions actions={reply.actions} />
            </div>
          ) : (
            <p>
              {tips.length === 0
                ? 'Por hoy no tengo nada más que decirte. Pregúntame lo que quieras de la lista.'
                : `He mirado tus entrenos. Abajo tienes ${tips.length === 1 ? 'lo más importante' : `${tips.length} cosas, de más a menos importante`}.`}
            </p>
          )}
        </CoachBubble>
      </div>

      <div className="chips coach-questions" role="group" aria-label="Preguntas">
        {(Object.keys(QUESTIONS) as QuestionId[]).map((id) => (
          <button key={id} className={`chip${question === id ? ' on' : ''}`} aria-pressed={question === id} onClick={() => setQuestion(question === id ? null : id)}>
            {QUESTIONS[id]}
          </button>
        ))}
        <button className="chip accent" onClick={() => navigate('/program')}>
          <Icon name="plus" size={16} /> Créame un programa
        </button>
      </div>

      {tips.length > 0 && <h2 className="section-title">Consejos</h2>}
      {tips.map((t) => (
        <TipCard key={t.id} tip={t} />
      ))}

      <div className="card group">
        <div className="switch-row">
          <span className="grow">Objetivo</span>
          <button className="chip" onClick={chooseGoal}>
            {GOALS[settings.goal].label}
          </button>
        </div>
      </div>
      <p className="small muted">
        {settings.name} aplica reglas a los datos que hay en este móvil: no es una persona, no ve tu técnica y no sustituye a un
        médico. Si algo te duele, para y consúltalo.
      </p>
    </Page>
  );
}
