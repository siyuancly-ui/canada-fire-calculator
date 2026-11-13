import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { track } from '../analytics'
import { exportPlanFile, importPlanFile } from '../store'

/**
 * FE-49: a plan saved only in this browser's localStorage disappears with a
 * cleared cache, a different browser, or a rebuilt copy of the app. These two
 * buttons move it to an ordinary local file instead: export writes the
 * recorded plan to a JSON file the user keeps wherever they like, import
 * reads one back in. Shared by the professional toolbar and the guided
 * review page, the same way ResetPlan is.
 */
export function PlanBackup() {
  const { t } = useTranslation()
  const fileInput = useRef<HTMLInputElement>(null)
  const [pendingFile, setPendingFile] = useState<{ name: string; text: string } | null>(null)
  const [status, setStatus] = useState<'exported' | 'invalid' | 'imported' | null>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (pendingFile) cancelRef.current?.focus() }, [pendingFile])

  const runExport = () => {
    const ok = exportPlanFile()
    track('plan_export', { ok })
    setStatus(ok ? 'exported' : 'invalid')
  }

  const pickFile = () => fileInput.current?.click()

  const onFileChosen = async (file: File) => {
    const text = await file.text()
    setPendingFile({ name: file.name, text })
  }

  const confirmImport = () => {
    if (!pendingFile) return
    const result = importPlanFile(pendingFile.text)
    track('plan_import', { ok: result.ok })
    setPendingFile(null)
    if (!result.ok) { setStatus('invalid'); return }
    window.location.reload()
  }

  return <div className="plan-backup">
    <div className="plan-backup-actions">
      <button type="button" className="reset" data-testid="plan-export" onClick={runExport}>{t('planBackup.export')}</button>
      <button type="button" className="reset" data-testid="plan-import" onClick={pickFile}>{t('planBackup.import')}</button>
      <input ref={fileInput} type="file" accept="application/json" className="sr-only" data-testid="plan-import-file"
        aria-label={t('planBackup.import')}
        onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onFileChosen(file) }} />
    </div>
    <p className="hint">{t('planBackup.hint')}</p>
    {status === 'exported' && <p role="status" className="hint" data-testid="plan-export-done">{t('planBackup.exportDone')}</p>}
    {status === 'invalid' && <p role="alert" className="hint" data-testid="plan-import-invalid">{t('planBackup.invalid')}</p>}
    {pendingFile && <div role="alertdialog" aria-labelledby="plan-import-title" aria-describedby="plan-import-body" className="reset-confirm"
      onKeyDown={(event) => { if (event.key === 'Escape') setPendingFile(null) }}>
      <strong id="plan-import-title">{t('planBackup.confirmTitle')}</strong>
      <p id="plan-import-body">{t('planBackup.confirmBody', { name: pendingFile.name })}</p>
      <div className="reset-confirm-actions">
        <button ref={cancelRef} type="button" onClick={() => setPendingFile(null)} data-testid="plan-import-cancel">{t('planBackup.confirmCancel')}</button>
        <button type="button" className="danger" data-testid="plan-import-confirm" onClick={confirmImport}>{t('planBackup.confirmReplace')}</button>
      </div>
    </div>}
  </div>
}
