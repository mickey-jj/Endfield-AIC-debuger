import { createRoot } from 'react-dom/client'
import { GetDenseCatalogMessage } from './apis/simulation/messages'
import { DialogProvider } from './components/DialogHost'
import { Workbench } from './pages/workbench/Workbench'
import './style.css'
import './interior.css'
import './studio.css'

const root = createRoot(document.getElementById('root')!)
root.render(<main>正在读取工业目录…</main>)
new GetDenseCatalogMessage()
  .send()
  .then((c) =>
    root.render(
      <DialogProvider>
        <Workbench c={c} />
      </DialogProvider>,
    ),
  )
  .catch((error: Error) =>
    root.render(
      <main>
        无法加载工业目录 · {error.message}{' '}
        <button type="button" onClick={() => location.reload()}>
          重试
        </button>
      </main>,
    ),
  )
