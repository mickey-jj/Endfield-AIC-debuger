import { createRoot } from 'react-dom/client'
import { GetDenseCatalogMessage } from './apis/simulation/messages'
import { Workbench } from './pages/workbench/Workbench'
import './style.css'
import './interior.css'
import './studio.css'

// Match the original 1920 × 1080 workbench design viewport.
function fitWorkbench() {
  const scale = Math.min(1, window.innerWidth / 1920, window.innerHeight / 1000)
  document.documentElement.style.setProperty('--scale', String(scale))
}
fitWorkbench()
window.addEventListener('resize', fitWorkbench)
const root = createRoot(document.getElementById('root')!)
root.render(<main>正在读取工业目录…</main>)
new GetDenseCatalogMessage()
  .send()
  .then((c) => root.render(<Workbench c={c} />))
  .catch((error) =>
    root.render(
      <main>
        无法加载工业目录 · {error.message} <button onClick={() => location.reload()}>重试</button>
      </main>,
    ),
  )
