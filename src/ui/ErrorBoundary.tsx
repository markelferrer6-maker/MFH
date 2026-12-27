import { Component, type ReactNode } from 'react';
import { exportToFile } from '../features/actions';

/**
 * Si una pantalla falla, se muestra esto en vez de una pantalla negra. Los datos están en la
 * base de datos del móvil y no dependen de la pantalla, así que se ofrece también sacarlos.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null; note: string }> {
  state = { error: null as Error | null, note: '' };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    const { error, note } = this.state;
    if (!error) return this.props.children;
    return (
      <main className="content crash" role="alert">
        <h1>Esta pantalla ha fallado</h1>
        <p className="muted">Tus entrenos siguen guardados en el móvil. Vuelve a Inicio; si se repite, exporta una copia y dime qué estabas haciendo.</p>
        <button
          className="btn primary block lg"
          onClick={() => {
            window.location.hash = '#/';
            window.location.reload();
          }}
        >
          Volver a Inicio
        </button>
        <button
          className="btn block"
          onClick={() => {
            exportToFile()
              .then((ok) => ok && this.setState({ note: 'Copia exportada.' }))
              .catch((e: unknown) => this.setState({ note: `No se pudo exportar: ${String(e)}` }));
          }}
        >
          Exportar copia
        </button>
        {note && <p className="small">{note}</p>}
        <p className="small muted" style={{ overflowWrap: 'anywhere' }}>
          {error.name}: {error.message}
        </p>
      </main>
    );
  }
}
