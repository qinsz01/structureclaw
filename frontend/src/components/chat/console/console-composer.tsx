import { ArrowUp, FileText, Loader2, Paperclip, PanelRightOpen, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ConsoleState } from './use-console-state'

export function ConsoleComposer({ state }: { state: ConsoleState }) {
  const { t, files, setFiles, fileInputRef, text, setText, busy, uploading, active, submit, isIdle } = state
  return <div className="rounded-[24px] border border-border/70 bg-background/70 p-2.5 dark:border-white/10 dark:bg-black/20">
    <input ref={fileInputRef} type="file" multiple aria-label={t('attachFile')} className="hidden" disabled={busy}
      onChange={event => { const selected = Array.from(event.target.files ?? []); setFiles(previous => [...previous, ...selected]); event.target.value = '' }} />
    {files.length > 0 && <div className="mb-2 flex flex-wrap gap-1.5 px-3">{files.map((file, index) => <span key={index}
      className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/70 px-2 py-0.5 text-[11px] text-muted-foreground dark:border-white/10 dark:bg-white/5">
      <FileText className="h-3 w-3 shrink-0" /><span className="max-w-[120px] truncate">{file.name}</span>
      <button type="button" aria-label={`${t('removeAttachment')} ${file.name}`} disabled={busy} className="ml-0.5 rounded-full hover:text-foreground"
        onClick={() => setFiles(previous => previous.filter((_, at) => at !== index))}><X className="h-3 w-3" /></button>
    </span>)}</div>}
    <textarea aria-label={t('composerPlaceholder')} className="flex w-full min-h-[96px] resize-none rounded-md border-0 bg-transparent px-3 py-2.5 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-hidden focus-visible:ring-0 [@media(max-height:500px)]:min-h-14"
      placeholder={t('composerPlaceholder')} value={text} disabled={busy} onChange={event => setText(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit() } }} />
    <div className="h-px w-full bg-border dark:bg-white/10" />
    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
      <span className="rounded-full border border-border/70 bg-background/70 px-2.5 py-0.5 text-xs text-muted-foreground dark:border-white/10 dark:bg-white/5">{t('conversationIdShort')} {active?.id.slice(0, 8) ?? t('notCreated')}</span>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" className="rounded-full text-xs" onClick={() => { if (isIdle) state.setActivePanel('context'); state.setResultDialogOpen(true) }}>
          <PanelRightOpen className="h-3.5 w-3.5" />{isIdle ? t('contextTab') : t('showResults')}
        </Button>
        <Button type="button" variant="outline" size="icon" aria-label={t('attachFile')} className="rounded-full" disabled={busy} onClick={() => fileInputRef.current?.click()}>
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
        </Button>
        <Button type="button" className="rounded-full bg-cyan-300 px-5 text-slate-950 hover:bg-cyan-200" disabled={busy || (!text.trim() && !files.length)} onClick={() => void submit()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}{uploading ? t('uploadingFile') : busy ? t('toolRunning') : t('sendMessage')}
        </Button>
      </div>
    </div>
  </div>
}
