import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BoardView } from './Board.tsx';
import { EpisodeView } from './Episode.tsx';
import { LessonsView } from './Lessons.tsx';
import './styles.css';

// Hash routes: #/  ·  #/ep/<subject>/<folder>[/<stage>]  ·  #/lessons
function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
}

function App() {
  const route = useHash();
  let view;
  if (route[0] === 'ep' && route[1] && route[2]) view = <EpisodeView key={`${route[1]}/${route[2]}`} subject={route[1]} folder={route[2]} stage={route[3]} />;
  else if (route[0] === 'lessons') view = <LessonsView />;
  else view = <BoardView />;
  return (
    <>
      <header className="topbar">
        <a href="#/" className="brand">
          🎬 Shorts studio
        </a>
        <nav>
          <a href="#/" className={!route[0] ? 'active' : ''}>
            Board
          </a>
          <a href="#/lessons" className={route[0] === 'lessons' ? 'active' : ''}>
            Lessons
          </a>
        </nav>
      </header>
      <main>{view}</main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
