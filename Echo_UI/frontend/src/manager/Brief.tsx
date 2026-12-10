import clsx from 'clsx'
import { AlertTriangle, ArrowRight, BellPlus, Briefcase, Check, ChevronDown, FileText, History, Loader2, Mail, MessagesSquare, PenLine, ShieldCheck, ShieldX, Table2, WandSparkles } from 'lucide-react'
import { mailtoUrl } from './PartnerActions'
import WorkJourney from './WorkJourney'
import { loadSteps, saveSteps, type StepStatus } from './store'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { EvidenceChart } from '../components/run/Charts'
import { SqlBlock } from '../components/run/Evidence'
import { ALL_AGENTS, agentLabel, type AgentName } from '../lib/agents'
import { isSql, type Artifact, type Example, type RunMeta, type SqlEvidence, type TriangleSide } from '../lib/api'
import { ROLES } from './AgentStage'
import DiscoverySection from './DiscoverySection'
import { ChartFailedNote, SourcedText } from './AnswerBubble'
import Fold from './Fold'
import StateOfTeam from './StateOfTeam'
import { ActionIcon, Tiles, answerActions, toneStyle } from './visual'
import { useEscape } from './motion'

const agentColor = (name: AgentName) => ALL_AGENTS.find((a) => a.name === name)!.color

/** A card owned by one agent: their colour, name and role on top. */
function AgentCard({ agent, title, children, className, muted }: { agent: AgentName; title: string; children: ReactNode; className?: string; muted?: boolean }) {
  const meta = ALL_AGENTS.find((a) => a.name === agent)!
  return (
    <section
      className={clsx('rounded-2xl border bg-white p-5 dark:bg-slate-900', muted ? 'border-dashed border-slate-200 dark:border-slate-800' : 'agent-wash border-slate-200 dark:border-slate-800', className)}
      style={{ '--agent': meta.color, borderTop: muted ? undefined : `3px solid color-mix(in srgb, ${meta.color} 55%, transparent)` } as CSSProperties}
    >
      <div className="mb-3 flex items-center gap-2.5">
        <span className="agent-tint grid size-8 place-items-center rounded-full" style={{ '--agent': meta.color } as CSSProperties}>
          <meta.icon className="size-4" />
        </span>
        <div>
          <div className="text-sm font-semibold leading-tight">{title}</div>
          <div className="text-[11px] text-slate-500">
            {agentLabel(agent)} · {ROLES[agent].title}
          </div>
        </div>
      </div>
      {children}
    </section>
  )
}

const TONE = {
  good: 'text-indigo-700 dark:text-indigo-300',
  fair: 'text-amber-700 dark:text-amber-300',
  poor: 'text-rose-600 dark:text-rose-400',
  neutral: 'text-slate-900 dark:text-white',
}

function Side({ title, side }: { title: string; side: TriangleSide }) {
  return (
    <div className="agent-wash rounded-xl p-4 ring-1 ring-white/60 dark:ring-slate-800" style={{ '--agent': agentColor(side.agent as AgentName) } as CSSProperties}>
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
        <span className="size-2 rounded-full" style={{ background: agentColor(side.agent as AgentName) }} /> {title}
      </div>
      <div className={clsx('mt-1 text-3xl font-semibold tracking-tight', TONE[side.tone])}>{side.value}</div>
      <div className="text-xs text-slate-500 dark:text-slate-400">{side.label}</div>
    </div>
  )
}

function draftNote(example: Example) {
  const first = example.name.split(' ')[0]
  if (example.self_review) {
    const work = example.outcome.charAt(0).toLowerCase() + example.outcome.slice(1).replace(/\.$/, '')
    const yours = work.replace(/\bmy\b/g, 'your').replace(/\bI\b/g, 'you').replace(/\bwe\b/g, 'you').replace(/\bour\b/g, 'your')
    return `Hi ${first},\n\nI read in your self-review that you ${yours}, for ${example.team_helped}. It wasn't in your goals and I hadn't heard about it, so thank you for mentioning it. I'd like to hear more in our next one-to-one, and make sure it counts.\n\nThank you.`
  }
  if (example.discovered) {
    // Echo's finding is quoted as the record words it, so the note reads well whatever the wording.
    const said = example.outcome.trim().replace(/\.$/, '')
    return `Hi ${first},\n\nI came across this in ${example.team_helped}${example.team_helped.endsWith('s') ? "'" : "'s"} records: “${said}.” It wasn't in your goals and I hadn't heard about it, so thank you. I'd like to hear more in our next one-to-one, and make sure it counts.\n\nThank you.`
  }
  const outcome = example.outcome.charAt(0).toLowerCase() + example.outcome.slice(1).replace(/\.$/, '')
  return `Hi ${first},\n\nI wanted to recognize the work you did for ${example.team_helped} on ${new Date(example.date + 'T00:00:00').toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}. Because of it, ${outcome}. Helping another team like this matters, and I want to make sure it is seen.\n\nThank you.`
}

/** Thanks only counts if it comes from the manager, so a note needs at least this much in their own words. */
export const OWN_WORDS_MIN = 15

/** Puts the manager's own line into a drafted note, just before the sign-off. */
export function withOwnWords(text: string, own: string) {
  const line = own.trim()
  if (!line) return text
  const blocks = text.trimEnd().split(/\n\s*\n/)
  if (blocks.length < 2) return `${text.trimEnd()}\n\n${line}`
  return [...blocks.slice(0, -1), line, blocks.at(-1)].join('\n\n')
}

/** The required "in your own words" line: recognition that reads as machine-written does more harm than none. */
export function OwnWords({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  const short = value.trim().length < OWN_WORDS_MIN
  return (
    <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-500/30 dark:bg-amber-500/10">
      <label htmlFor={id} className="text-xs font-semibold text-amber-900 dark:text-amber-200">
        Add a line in your own words (required)
      </label>
      <p className="text-[11px] text-amber-800/80 dark:text-amber-200/70">Echo wrote the starting point. Thanks only means something when it's yours, like what this help meant to you or the team.</p>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={2}
        placeholder="e.g. Your checklist saved us a week of back-and-forth before the release."
        className="mt-2 w-full resize-y rounded-lg border border-amber-200 bg-white p-2 text-sm outline-none focus:border-indigo-400 dark:border-amber-500/30 dark:bg-slate-950"
      />
      {short && value.length > 0 && <p className="text-[11px] text-amber-800 dark:text-amber-200">A little more, please: one full sentence.</p>}
    </div>
  )
}

/** Copy and Open in email, both held back until the manager has added their own line. */
export function SendButtons({ ready, text, to, subject, onSent, copyLabel = 'Copy' }: { ready: boolean; text: string; to: string; subject: string; onSent?: () => void; copyLabel?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <>
      <button
        disabled={!ready}
        onClick={() => {
          navigator.clipboard?.writeText(text).catch(() => undefined)
          setCopied(true)
        }}
        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-sm font-medium hover:border-indigo-300 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700"
      >
        {copied ? <Check className="size-4" /> : <FileText className="size-4" />} {copied ? 'Copied' : copyLabel}
      </button>
      {ready ? (
        <a href={mailtoUrl(to, subject, text)} onClick={onSent} className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-500">
          <Mail className="size-4" /> Open in email
        </a>
      ) : (
        <span title="Add a line in your own words first" className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white opacity-40">
          <Mail className="size-4" /> Open in email
        </span>
      )}
    </>
  )
}

export function DraftNoteDialog({ example, onClose }: { example: Example; onClose: () => void }) {
  const [text, setText] = useState(() => draftNote(example))
  const [own, setOwn] = useState('')
  useEscape(onClose)
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <div className="absolute inset-0 bg-slate-950/40" onClick={onClose} />
      <div className="slide-in relative max-h-[calc(100%-2rem)] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl dark:bg-slate-900">
        <div className="flex items-center gap-2 text-base font-semibold">
          <PenLine className="size-4 text-indigo-500" /> Draft recognition note
        </div>
        <p className="mt-1 text-xs text-slate-500">A starting point from the work record. Edit anything, then send it from your own email.</p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={7}
          className="mt-3 w-full resize-y rounded-xl border border-slate-200 bg-white p-3 text-sm leading-relaxed outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-950"
        />
        <OwnWords id="own-words-note" value={own} onChange={setOwn} />
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <button onClick={onClose} className="rounded-xl px-3.5 py-2 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
            Close
          </button>
          <SendButtons
            ready={own.trim().length >= OWN_WORDS_MIN}
            text={withOwnWords(text, own)}
            to=""
            subject={`Thank you for your work with ${example.team_helped}`}
            copyLabel="Copy note"
          />
        </div>
      </div>
    </div>
  )
}

const STATUS: Record<StepStatus, { label: string; next: StepStatus; tone: string }> = {
  todo: { label: 'To do', next: 'doing', tone: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' },
  doing: { label: 'In progress', next: 'done', tone: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300' },
  done: { label: 'Done', next: 'todo', tone: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-300' },
}

/** The recommended steps as a small to-do list: click a status to move it on. Saved in this browser only. */
function StepChecklist({ runId, steps }: { runId: string; steps: string[] }) {
  const [status, setStatus] = useState(() => loadSteps(runId))
  const set = (i: number, next: StepStatus) => {
    const updated = { ...status, [i]: next }
    setStatus(updated)
    saveSteps(runId, updated)
  }
  return (
    <>
      <ol className="space-y-2 text-sm">
        {steps.map((step, i) => {
          const s = STATUS[status[i] ?? 'todo']
          return (
            <li key={i} className="flex items-start gap-3">
              <span className={clsx('font-semibold text-indigo-500', status[i] === 'done' && 'opacity-50')}>{i + 1}.</span>
              <span className={clsx('flex-1 transition', status[i] === 'done' && 'text-slate-400 line-through dark:text-slate-500')}>{step}</span>
              <button
                onClick={() => set(i, s.next)}
                title={`Mark as ${STATUS[s.next].label.toLowerCase()}`}
                className={clsx('shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition hover:ring-2 hover:ring-indigo-300', s.tone)}
              >
                {s.label}
              </button>
            </li>
          )
        })}
      </ol>
      <p className="mt-3 text-[11px] text-slate-500">Click a status to move it on. Saved in this browser only.</p>
    </>
  )
}

type BriefBlock =
  | { kind: 'table'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'text'; text: string; lead?: string }
  | { kind: 'excerpts'; items: { label: string; excerpt: string }[] }

/** Echo's answer as display blocks: label lines become headings, "Team: ..." leads go bold,
 * and the "X work: summary Excerpt: ..." paragraphs fold into one "Supporting records" list. */
const ABBREVIATION = /\b(?:vs|Dr|Mr|Mrs|Ms|Prof|St|Fig|Figs|e\.g|i\.e|U\.S|[ap]\.m)\.$/i
/** The first sentence of a paragraph and the rest. A citation chip after the full stop stays with the sentence; "vs." and "Dr." do not end it. */
export function splitFirstSentence(text: string): [string, string] {
  const boundary = /([.!?])((?:\s*\[[^\]\n]*\])*)(["\u201d\u2019)]*)\s+(?=[A-Z0-9"\u201c(])/g
  let m: RegExpExecArray | null
  while ((m = boundary.exec(text))) {
    if (m[1] === '.' && ABBREVIATION.test(text.slice(0, m.index + 1))) continue
    const end = m.index + m[1].length + m[2].length + m[3].length
    return [text.slice(0, end).trim(), text.slice(end).trim()]
  }
  return [text.trim(), '']
}

export function briefBlocks(answer: string): BriefBlock[] {
  const blocks: BriefBlock[] = []
  for (const paragraph of answer.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)) {
    const excerpt = paragraph.match(/^(.+?)\s+Excerpt:\s+([\s\S]+)$/)
    const lead = paragraph.match(/^([A-Z][^:.\n[]{1,60}):\s+([\s\S]+)$/)
    if (isTable(paragraph)) blocks.push({ kind: 'table', text: paragraph })
    else if (/^[^\n.[]{1,90}:$/.test(paragraph)) blocks.push({ kind: 'heading', text: paragraph.slice(0, -1) })
    else if (excerpt) {
      const previous = blocks[blocks.length - 1]
      const item = { label: excerpt[1].replace(/:\s*/, ': '), excerpt: excerpt[2] }
      if (previous?.kind === 'excerpts') previous.items.push(item)
      else blocks.push({ kind: 'excerpts', items: [item] })
    } else if (lead) blocks.push({ kind: 'text', lead: lead[1], text: lead[2] })
    else blocks.push({ kind: 'text', text: paragraph })
  }
  return blocks
}

/** The raw "Source rows" tables of an answer: a label line, then a table of several rows. They move out of the written
 * answer (the chart and the explanation say it better) and sit behind "Show the data". A one-row table is the figure itself and stays. */
export function foldSourceTables(blocks: BriefBlock[]): { blocks: BriefBlock[]; tables: string[] } {
  const kept: BriefBlock[] = []
  const tables: string[] = []
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]
    const next = blocks[i + 1]
    const labelled = (block.kind === 'text' || block.kind === 'heading') && /^source rows/i.test(block.text.trim())
    if (labelled && next?.kind === 'table' && next.text.trim().split('\n').filter((line) => !/^\|[\s|:-]+\|$/.test(line.trim())).length > 2) {
      tables.push(next.text)
      i++
    } else kept.push(block)
  }
  return { blocks: kept, tables }
}

const isTable = (text: string) => text.trim().split('\n').every((line) => line.trim().startsWith('|'))
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
const label = (name: string) => name.replace(/_/g, ' ')

/** Echo's markdown table; a one-row table (a catalog metric) reads better as label / value pairs. */
function MarkdownTable({ text }: { text: string }) {
  const [head, ...body] = text.trim().split('\n').filter((line) => !/^\|[\s|:-]+\|$/.test(line.trim())).map(cells)
  if (body.length === 1)
    return (
      <dl className="mb-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto]">
        {head.map((name, i) => (
          <div key={name} className="contents">
            <dt className="border-b border-slate-100 py-1 text-slate-500 dark:border-slate-800">{label(name)}</dt>
            <dd className="border-b border-slate-100 py-1 text-right font-medium tabular-nums dark:border-slate-800">{body[0][i]}</dd>
          </div>
        ))}
      </dl>
    )
  return (
    <div className="mb-2 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs text-slate-500 dark:bg-slate-800/60">
          <tr>{head.map((name) => <th key={name} className="px-3 py-1.5 font-medium">{label(name)}</th>)}</tr>
        </thead>
        <tbody>
          {body.map((row, r) => (
            <tr key={r} className="border-t border-slate-100 dark:border-slate-800">
              {row.map((cell, c) => <td key={c} className="px-3 py-1.5 tabular-nums">{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** While the agents work, each card waits with its agent's live status. */
export function BriefPending({ activity }: { activity: Partial<Record<AgentName, string>> }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {(['Orchestrator', 'DataBuilder', 'TextBuilder', 'Verifier', ...(activity.Discovery ? ['Discovery'] : [])] as AgentName[]).map((agent) => (
        <AgentCard key={agent} agent={agent} title={agent === 'Orchestrator' ? 'What this means' : agent === 'DataBuilder' ? 'The records' : agent === 'TextBuilder' ? "The team's voice" : agent === 'Discovery' ? 'Cross-team patterns' : 'The fact-check'} muted>
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <Loader2 className="size-4 animate-spin" style={{ color: agentColor(agent) }} />
            {activity[agent] ?? 'Waiting for the coordinator…'}
          </div>
        </AgentCard>
      ))}
    </div>
  )
}

export default function Brief({
  meta,
  artifact,
  managerId,
  onOpenPulse,
  onTrack,
  tracked,
  onAct,
  rail = false,
}: {
  meta: RunMeta
  artifact: Artifact | null
  managerId: string
  onOpenPulse: () => void
  onTrack: (items: NonNullable<Artifact['watch']>) => void
  tracked: boolean
  /** Opens the Action Center with a plan built from this answer. */
  onAct?: () => void
  /** Show the "In this answer" contents panel beside the sections (the latest answer only). */
  rail?: boolean
}) {
  const [openSource, setOpenSourceState] = useState<string | null>(null)
  const [openFrom, setOpenFrom] = useState<'answer' | 'checks'>('answer')
  const setOpenSource = (id: string | null, from: 'answer' | 'checks' = 'answer') => {
    setOpenSourceState(id)
    setOpenFrom(from)
  }
  const [draft, setDraft] = useState<Example | null>(null)
  const [fullBrief, setFullBrief] = useState(false)
  const [showData, setShowData] = useState(false)
  const flowRef = useRef<HTMLDivElement>(null)

  if (!artifact || meta.state === 'failed' || meta.state === 'cancelled' || artifact.status === 'failed') {
    return (
      <>
        <AgentCard agent="Orchestrator" title="The answer">
          <p className="flex items-start gap-2 text-sm text-slate-600 dark:text-slate-300">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
            {meta.state === 'cancelled' ? 'You stopped this question.' : "Echo couldn't finish this one — usually a temporary model limit. Try again later, or switch to Demo."}
          </p>
        </AgentCard>
        {/* Discovery is checked by code and published even when Orchestrator's answer fails (plan 3.6). */}
        {(artifact?.discovery_section?.present || artifact?.discovery?.findings?.length) && <DiscoverySection managerId={managerId} runId={meta.id} section={artifact.discovery_section} discovery={artifact.discovery} />}
      </>
    )
  }

  const declined = artifact.status === 'declined'
  const allEvidence = [...(artifact.evidence ?? []), ...(artifact.delegations ?? []).flatMap((d) => d.evidence ?? [])]
  const sources = new Map<string, SqlEvidence | null>()
  for (const item of allEvidence) if (!sources.has(item.citation_id)) sources.set(item.citation_id, isSql(item) ? item : null)
  const queries = [...sources.values()].filter((e): e is SqlEvidence => !!e && !e.sql.startsWith('--'))
  const charts = (artifact.visualization?.charts ?? []).flatMap((spec) => {
    const source = sources.get(spec.source_id)
    return source ? [{ spec, source }] : []
  })
  const chartFailed = !(artifact.visualization?.charts?.length) && !!artifact.visualization?.requested && !!artifact.visualization?.reason
  const verified = artifact.verification?.decision === 'accept' && artifact.verification?.status !== 'failed' && artifact.status === 'complete'
  const opened = openSource ? sources.get(openSource) : null
  const made = artifact.made
  const conflict = artifact.triangle?.agreement === 'conflict'
  const talking = meta.question.toLowerCase().startsWith('prepare me')
  // An answer with a headline leads with a card (headline, numbers, actions) and folds the detail away.
  const card = !!artifact.headline
  const actions = answerActions(artifact)
  // A person Discovery found is shown once, in its card, so "Worth recognizing" lists only the others.
  const found = artifact.discovery?.findings ?? []
  const examples = (artifact.examples ?? []).filter((e) => !found.some((f) => f.employee_ids.includes(e.employee_id) || f.contribution_id === e.contribution_id))
  // Discovery's rows only get a "Draft note" button when the person is also one of the examples; otherwise the list below is the only place to draft.
  const discoveryCanDraft = found.length > 0 && found.every((f) => (artifact.examples ?? []).some((e) => f.employee_ids.includes(e.employee_id) || f.contribution_id === e.contribution_id))
  // The answer's own explanation, one sentence per line, without citation tags (the sources stay in "The full answer").
  const meaning = !card
    ? []
    : artifact.meaning?.length
      ? artifact.meaning
      : artifact.answer
        .split('\n')
        // Tables and section labels ("Source rows (catalog metric):") are not sentences.
        .filter((line) => !line.trim().startsWith('|') && !/:\s*(\[[^\]]*\])?\s*$/.test(line.trim()))
        .join('\n')
        .replace(/\s*\[[A-Za-z][A-Za-z_]*\d*(?::[A-Za-z0-9_-]+)?\]/g, '')
        .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 4)
  const lead = /\d[\d,.]*/.exec(meaning[0] ?? '')?.[0]
  const meaningShort = (meaning.length > 2 && lead && artifact.headline?.includes(lead) ? meaning.slice(1) : meaning).slice(0, 2)
  const { blocks: allBlocks, tables: dataTables } = foldSourceTables(briefBlocks(artifact.answer))
  // Without a headline card the brief's first sentence becomes the headline, so every answer opens with its one-line result.
  const firstBlock = allBlocks[0]
  const firstText = !card && firstBlock?.kind === 'text' ? firstBlock : null
  const [leadSentence, leadRest] = firstText ? splitFirstSentence(firstText.text) : ['', '']
  // A very long "sentence" means no real sentence end was found: show the whole brief as before, not a wall of text as the headline.
  const leadUsed = !!leadSentence && leadSentence.length <= 240
  // A label such as "Clarification needed:" stays with the headline.
  const liveLead = leadUsed ? (firstText?.lead ? `${firstText.lead}: ${leadSentence}` : leadSentence) : ''
  const baseBlocks: BriefBlock[] = leadUsed ? [...(leadRest ? [{ kind: 'text' as const, text: leadRest }] : []), ...allBlocks.slice(1)] : allBlocks
  // Without a headline card the brief is the answer itself; it opens with its first two paragraphs and the rest is one click away.
  let paragraphs = 0
  const cut = baseBlocks.findIndex((b) => b.kind === 'text' && ++paragraphs > 1)
  const shortened = !card && !fullBrief && cut > 0
  const shownBlocks = shortened ? baseBlocks.slice(0, cut) : baseBlocks
  const chips = found.length > 0 || examples.length > 0 ? actions.filter((a) => a.kind !== 'recognize') : actions
  const chartFold = charts.length > 0 && (
    <Fold
      title={charts.length === 1 ? charts[0].spec.title : `${charts.length} charts`}
      icon={<span className="size-2.5 rounded-full" style={{ background: agentColor('Visualizer') }} />}
      meta="Charts"
    >
      <div className="space-y-5">
        {charts.map(({ spec, source }, i) => (
          <div key={i}>
            {charts.length > 1 && <div className="mb-1 text-sm font-medium">{spec.title}</div>}
            <EvidenceChart spec={spec} evidence={source} height={260} runId={meta.id} />
          </div>
        ))}
      </div>
    </Fold>
  )
  const steps = artifact.next_steps?.length > 0 && (
    <Fold title={talking ? 'Talking points' : 'What to do first'} defaultOpen={!card}>
      {talking ? (
        <ol className="space-y-1.5 text-sm">
          {artifact.next_steps.map((step, i) => (
            <li key={i} className="flex gap-2">
              <span className="font-semibold text-indigo-500">{i + 1}.</span> {step}
            </li>
          ))}
        </ol>
      ) : (
        <StepChecklist runId={meta.id} steps={artifact.next_steps} />
      )}
    </Fold>
  )
  const people = (
    <>
      {(artifact.discovery_section?.present || found.length > 0) && <DiscoverySection managerId={managerId} runId={meta.id} section={artifact.discovery_section} discovery={artifact.discovery} examples={artifact.examples} onDraft={setDraft} />}
      {examples.length > 0 && (
        <Fold title={found.length > 0 ? 'Also worth recognizing' : 'Worth recognizing'} meta={`${examples.length} ${examples.length === 1 ? 'person' : 'people'}`} defaultOpen={found.length === 0 || !discoveryCanDraft}>
          <p className="mb-3 text-xs text-slate-500">{artifact.examples_note ?? 'Praised by the team they helped, but not yet recognized.'}</p>
          <ul className="space-y-2">
            {examples.map((example) => (
              <li key={example.contribution_id} className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/50">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">
                    {example.name} <span className="font-normal text-slate-500">helped {example.team_helped}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {example.outcome} · {example.date}
                  </div>
                </div>
                <button onClick={() => setDraft(example)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium hover:border-indigo-300 hover:text-indigo-700 dark:border-slate-700 dark:hover:border-indigo-500">
                  <PenLine className="size-3.5" /> Draft note
                </button>
              </li>
            ))}
          </ul>
        </Fold>
      )}
    </>
  )
  const visual = (
    <>
          {/* The work's journey and its chart sit side by side on wide screens. */}
      {/* A requested chart that failed says so in its slot, so the journey is never mistaken for it. */}
      {artifact.journey && !chartFold ? (
        <div className={clsx('grid gap-4', chartFailed && '2xl:grid-cols-2')}>
          <WorkJourney steps={artifact.journey.steps} quarter={artifact.journey.quarter} />
          {chartFailed && <ChartFailedNote reason={artifact.visualization!.reason!} />}
        </div>
      ) : chartFailed ? (
        <ChartFailedNote reason={artifact.visualization!.reason!} />
      ) : (
        chartFold
      )}
    </>
  )
  const briefBody = (
    <>
            <div className="text-[15px] leading-7">
              {shownBlocks.map((block, i) => {
                const cited = (text: string) => <SourcedText text={text} sources={sources} onOpen={(id) => setOpenSource(openSource === id ? null : id)} onOpenPulse={onOpenPulse} />
                if (block.kind === 'table') return <MarkdownTable key={i} text={block.text} />
                if (block.kind === 'heading')
                  return <h4 key={i} className="mb-1 mt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-400 first:mt-0">{block.text}</h4>
                if (block.kind === 'excerpts')
                  return (
                    <details key={i} className="mb-2 rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-700">
                      <summary className="cursor-pointer font-medium text-slate-600 dark:text-slate-300">Supporting records ({block.items.length})</summary>
                      <ul className="mt-2 space-y-2">
                        {block.items.map((item, j) => (
                          <li key={j}>
                            <b className="font-medium">{item.label}</b>
                            <span className="block text-slate-500 dark:text-slate-400">{cited(item.excerpt)}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )
                return (
                  <p key={i} className="mb-2 last:mb-0">
                    {block.lead && <b className="font-semibold">{block.lead}: </b>}
                    {cited(block.text)}
                  </p>
                )
              })}
            </div>
            {!card && cut > 0 && (
              <button onClick={() => setFullBrief(!fullBrief)} className="mt-2 text-sm font-medium text-indigo-700 hover:underline dark:text-indigo-300">
                {fullBrief ? 'Show less' : 'Show the full answer'}
              </button>
            )}
            {opened && openFrom === 'answer' && (
              <div className="slide-in mt-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                <div className="mb-2 flex items-center justify-between text-xs font-medium text-slate-500">
                  Data behind this
                  <button className="hover:text-slate-800 dark:hover:text-slate-200" onClick={() => setOpenSource(null)}>
                    Hide
                  </button>
                </div>
                <SqlBlock evidence={opened} />
              </div>
            )}
    </>
  )
  const brief = (
    <AgentCard agent="Orchestrator" title="What this means">
      {briefBody}
    </AgentCard>
  )
  const briefCard = card && (meaningShort.length > 0 || actions.length > 0) && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              {/* Explain the numbers before suggesting anything: what they mean, and whether it's one person or many. */}
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">What this means</div>
              {fullBrief && <div className="slide-in">{briefBody}</div>}
              {meaningShort.length > 0 && !fullBrief && (
                <div>
                  <ul className="space-y-1.5 text-[15px] leading-relaxed text-slate-700 dark:text-slate-200">
                    {meaningShort.map((line) => (
                      <li key={line} className="flex gap-2">
                        <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-indigo-400" aria-hidden />
                        {line}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <button onClick={() => setFullBrief(!fullBrief)} aria-expanded={fullBrief} className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700 hover:underline dark:text-indigo-300">
                {fullBrief ? 'Hide the full answer' : 'Show the full answer'} <ChevronDown className={clsx('size-4 transition-transform', fullBrief && 'rotate-180')} />
              </button>
              {actions.length > 0 && (
                <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <div className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">What you can do</div>
                  <div className="flex flex-wrap gap-2">
                    {chips.map((action) => (
                      <button
                        key={action.title}
                        onClick={onAct}
                        disabled={!onAct}
                        className="tone-card inline-flex items-center gap-2 rounded-xl py-1.5 pl-1.5 pr-3 text-left text-sm font-medium transition hover:-translate-y-0.5 disabled:hover:translate-y-0"
                        style={toneStyle(action.tone)}
                      >
                        <ActionIcon action={action} size="sm" /> {action.title}
                      </button>
                    ))}
                  </div>
                  {onAct && (
                    <button onClick={onAct} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500">
                      <WandSparkles className="size-4" /> Act on this <ArrowRight className="size-4" />
                    </button>
                  )}
                </div>
              )}
            </section>
  )
  // The order: the one-line answer, then what it means (the main thing, left and wider) beside Discovery (who), then the chart. They stack in that order on narrow screens.
  const hasPeople = !!(artifact.discovery_section?.present || found.length > 0 || examples.length > 0)
  const hasVisual = charts.length > 0 || !!artifact.journey || chartFailed
  const rightCard = card ? briefCard : baseBlocks.length > 0 ? brief : null
  // Left (wider): the summary, with the chart under it. Right: Discovery. Narrow screens stack them in that order.
  const mainColumn = (rightCard || hasVisual || dataTables.length > 0) && (
    <div className="min-w-0 space-y-4">
      {/* A chart question answers with the chart first; the explanation sits under it. */}
      {charts.length > 0 && visual}
      {rightCard}
      {charts.length === 0 && hasVisual && visual}
      {dataTables.length > 0 && (
        <div>
          <button onClick={() => setShowData(!showData)} aria-expanded={showData} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
            {showData ? 'Hide the data' : 'Show the data'} <ChevronDown className={clsx('size-4 transition-transform', showData && 'rotate-180')} />
          </button>
          {showData && <div className="slide-in mt-2">{dataTables.map((table, i) => <MarkdownTable key={i} text={table} />)}</div>}
        </div>
      )}
    </div>
  )
  const peopleAndBrief = (hasPeople || mainColumn) && (
    <div className={clsx(hasPeople && mainColumn ? 'grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start' : 'space-y-4')}>
      {mainColumn}
      {hasPeople && <div className="min-w-0 space-y-4">{people}</div>}
    </div>
  )
  const modeNote = artifact.status === 'declined'
    ? 'Declined before any data was read'
    : meta.mode === 'offline'
      ? 'Computed from your data'
      : meta.mode === 'replay'
        ? `Saved live answer${meta.recorded_at ? ` · ${new Date(meta.recorded_at).toLocaleDateString()}` : ''}`
        : meta.mode === 'demo'
          ? 'Sample answer · not specific to your question'
          : 'Live AI'

  return (
    <div className={clsx(rail && 'xl:grid xl:grid-cols-[minmax(0,1fr)_250px] xl:items-start xl:gap-5')}>
    <div ref={flowRef} className="brief-flow min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
        {meta.mode === 'replay' && <History className="size-3.5" />}
        {/* Unverified answers carry no top badge: "How Echo checked this" and Limitations say what is missing. */}
        {!declined && verified && (
          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 font-medium text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-300">
            <ShieldCheck className="size-3.5" /> {meta.mode === 'offline' ? 'Numbers rechecked' : 'Fact-checked'}
          </span>
        )}
        <span>{modeNote}</span>
        <span>·</span>
        <span>
          {/* Echo may narrow the request to the question's period ("For Q2 2026 ..."). */}
          {artifact.scope?.start_date ?? meta.start_date} → {artifact.scope?.end_date ?? meta.end_date}
        </span>
      </div>

      {declined ? (
        <>
          <AgentCard agent="Orchestrator" title="Echo declined this request">
            <p className="flex items-start gap-2 text-[15px] leading-7">
              <ShieldX className="mt-1 size-5 shrink-0 text-rose-500" />
              {artifact.answer}
            </p>
          </AgentCard>
          <AgentCard agent="Verifier" title="Why">
            <p className="text-sm font-medium">{artifact.guardrail?.rule}</p>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{artifact.guardrail?.detail}</p>
            <ul className="mt-3 space-y-1.5 text-sm">
              {artifact.next_steps.map((step) => (
                <li key={step} className="flex gap-2">
                  <span className="text-indigo-500">→</span> {step}
                </li>
              ))}
            </ul>
            <button onClick={onOpenPulse} className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400">
              <MessagesSquare className="size-4" /> Open Team pulse
            </button>
          </AgentCard>
        </>
      ) : (
        <>
          {card && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <p className="text-lg font-semibold leading-snug tracking-tight sm:text-xl">{artifact.headline}</p>
              {artifact.tiles && artifact.tiles.length > 0 && (
                <div className="mt-4">
                  <Tiles tiles={artifact.tiles} />
                </div>
              )}
            </section>
          )}
          {!card && leadUsed && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <p className="text-lg font-semibold leading-snug tracking-tight sm:text-xl">
                <SourcedText text={liveLead} sources={sources} onOpen={(id) => setOpenSource(openSource === id ? null : id)} onOpenPulse={onOpenPulse} />
              </p>
            </section>
          )}
          {peopleAndBrief}
          {/* With a journey, the finding is already on screen, so the steps come next; otherwise they follow the brief. */}
          {artifact.journey && steps}


          {artifact.metrics && artifact.metrics.length > 0 && (
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {artifact.metrics.map((m) => (
                <div key={m.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                  <div className={clsx('text-2xl font-semibold tracking-tight', TONE[m.tone])}>{m.value}</div>
                  <div className="mt-1 text-xs text-slate-500">{m.label}</div>
                  {m.change && <div className={clsx('mt-1 text-xs font-medium', m.tone === 'neutral' ? 'text-slate-500' : TONE[m.tone])}>{m.change} since last time</div>}
                </div>
              ))}
            </section>
          )}

          {artifact.state_of_team && <StateOfTeam data={artifact.state_of_team} />}

          {!artifact.journey && steps}

          {/* The smaller sections sit in a compact grid, folded away behind "More detail" so an answer opens short. */}
          <MoreDetail>
          {artifact.journey && chartFold && <WorkJourney steps={artifact.journey.steps} quarter={artifact.journey.quarter} />}
          <div className="brief-minis">
          {artifact.triangle && (
            <Fold
              title="The evidence triangle"
              defaultOpen={false}
              meta={
                <span className={clsx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium', conflict ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300' : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-300')}>
                  {conflict ? <AlertTriangle className="size-3.5" /> : <Check className="size-3.5" />}
                  {conflict ? 'Sources disagree' : 'Sources agree'}
                </span>
              }
              className={clsx('rounded-2xl border', conflict ? 'border-amber-300 bg-amber-50/50 dark:border-amber-500/30 dark:bg-amber-500/5' : 'border-indigo-200 bg-indigo-50/40 dark:border-indigo-500/20 dark:bg-indigo-500/5')}
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <Side title="The work" side={artifact.triangle.work} />
                <Side title="The feedback" side={artifact.triangle.feedback} />
                <Side title="The voice" side={artifact.triangle.voice} />
              </div>
              <p className="mt-3 text-sm text-slate-700 dark:text-slate-300">{artifact.triangle.note}</p>
            </Fold>
          )}

          {artifact.impact && artifact.impact.length > 0 && (
            <Fold title="Why it matters" icon={<Briefcase className="size-4 text-amber-600 dark:text-amber-300" />} defaultOpen={false}>
              <ul className="space-y-1.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                {artifact.impact.map((point, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-2 size-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </Fold>
          )}


          {artifact.watch && artifact.watch.length > 0 && (
            <Fold title="How you'll know it helped" meta={tracked ? 'Tracking' : undefined} defaultOpen={false}>
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="py-1 font-medium">Measure</th>
                    <th className="py-1 font-medium">Now</th>
                    <th className="py-1 font-medium">Aim</th>
                  </tr>
                </thead>
                <tbody>
                  {artifact.watch.map((item) => (
                    <tr key={item.metric} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="py-1.5">{item.metric}</td>
                      <td className="py-1.5 font-medium tabular-nums">{item.baseline}</td>
                      <td className="py-1.5 text-slate-500">{item.goal}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button
                disabled={tracked}
                onClick={() => onTrack(artifact.watch!)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:bg-indigo-600"
              >
                {tracked ? <Check className="size-3.5" /> : <BellPlus className="size-3.5" />} {tracked ? 'Tracking' : 'Track next quarter'}
              </button>
            </Fold>
          )}

          <Fold
            title="How Echo checked this"
            defaultOpen={false}
            meta={`${queries.length} quer${queries.length === 1 ? 'y' : 'ies'}${made && made.findings_checked > 0 ? ` · ${made.findings_checked} claims checked` : ''}`}
          >
            <div className="grid gap-4 md:grid-cols-3">
              <AgentCard agent="DataBuilder" title="The records">
                {queries.length ? (
                  <ul className="space-y-2">
                    {queries.map((query, i) => (
                      <li key={query.citation_id}>
                        <button
                          onClick={() => setOpenSource(openSource === query.citation_id ? null : query.citation_id, 'checks')}
                          className="flex w-full items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-left text-sm hover:bg-slate-100 dark:bg-slate-800/50 dark:hover:bg-slate-800"
                        >
                          <span className="flex items-center gap-2">
                            <Table2 className="size-4" style={{ color: agentColor('DataBuilder') }} /> Query {i + 1}
                          </span>
                          <span className="text-xs text-slate-500">
                            {query.rows.length} row{query.rows.length === 1 ? '' : 's'}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-slate-500">No queries needed.</p>
                )}
              </AgentCard>

              <AgentCard agent="TextBuilder" title="The team's voice">
                {artifact.voice ? (
                  <>
                    <div className="text-sm">
                      {artifact.voice.topic} · {artifact.voice.responses} responses
                    </div>
                    <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div className="bg-indigo-400" style={{ width: `${artifact.voice.positive}%` }} />
                      <div className="bg-slate-300 dark:bg-slate-600" style={{ width: `${100 - artifact.voice.positive - artifact.voice.negative}%` }} />
                      <div className="bg-rose-300" style={{ width: `${artifact.voice.negative}%` }} />
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {artifact.voice.positive}% positive · {artifact.voice.negative}% negative
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-slate-500">{made?.survey_sources ? 'Used survey themes; no text shown.' : 'Not needed here.'}</p>
                )}
                <button onClick={onOpenPulse} className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                  <MessagesSquare className="size-4" /> Team pulse
                </button>
              </AgentCard>

              <AgentCard agent="Verifier" title="The fact-check">
                <ul className="space-y-1.5 text-sm">
                  <li className="flex items-start gap-2">
                    {verified ? <ShieldCheck className="mt-0.5 size-4 shrink-0 text-indigo-500" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />}
                    {verified ? 'Verified before you saw it' : 'Not fully verified'}
                  </li>
                  {queries.length > 0 && meta.mode === 'offline' && (
                    <li className="flex items-start gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-indigo-500" /> Every query re-run
                    </li>
                  )}
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-indigo-500" /> Only your team and dates
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-indigo-500" /> No individual responses
                  </li>
                </ul>
              </AgentCard>
            </div>
            {opened && openFrom === 'checks' && (
              <div className="slide-in mt-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                <SqlBlock evidence={opened} />
              </div>
            )}
          </Fold>

          {artifact.limitations?.length > 0 && (
            <Fold title="Limitations" defaultOpen={false} meta={artifact.limitations.length}>
              <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                {artifact.limitations.map((note, i) => (
                  <li key={i}>• {note}</li>
                ))}
              </ul>
            </Fold>
          )}
          </div>
          </MoreDetail>
        </>
      )}
      {draft && <DraftNoteDialog example={draft} onClose={() => setDraft(null)} />}
    </div>
    {rail && <AnswerContents container={flowRef} />}
    </div>
  )
}

/** Secondary sections stay folded away until asked for, so an answer opens short. */
function MoreDetail({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div data-fold data-plain="true" data-open={open ? 'true' : 'false'}>
      {/* Read by the "In this answer" panel, so it can show that more sits below. */}
      <span className="fold-title hidden">More detail</span>
      <span className="fold-meta hidden">Sources, checks and limits</span>
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="mx-auto flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 active:scale-[.98] dark:text-slate-300 dark:hover:bg-slate-800"
      >
        {open ? 'Show less' : 'More detail'}
        <ChevronDown className={clsx('size-4 transition-transform duration-300', open && 'rotate-180')} />
      </button>
      {open && <div className="slide-in mt-3">{children}</div>}
    </div>
  )
}

type Entry = { el: HTMLElement; title: string; meta: string; open: boolean; plain: boolean }

/** "In this answer": lists the answer's sections in order; a click opens that section and scrolls to it. */
function AnswerContents({ container }: { container: RefObject<HTMLDivElement | null> }) {
  const [entries, setEntries] = useState<Entry[]>([])
  const [active, setActive] = useState(0)
  useEffect(() => {
    const root = container.current
    if (!root) return
    const read = () =>
      setEntries(
        [...root.querySelectorAll<HTMLElement>('[data-fold]')]
          .filter((el) => el.closest('.brief-flow') === root)
          .map((el) => ({
            el,
            title: el.querySelector('.fold-title')?.textContent?.trim() ?? '',
            meta: el.querySelector('.fold-meta')?.textContent?.trim() ?? '',
            open: el.dataset.open === 'true',
            plain: el.dataset.plain === 'true',
          })),
      )
    read()
    const watcher = new MutationObserver(read)
    watcher.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-open'] })
    return () => watcher.disconnect()
  }, [container])
  if (!entries.length) return null
  const go = (entry: Entry, i: number) => {
    setActive(i)
    const opening = !entry.open
    // A plain dropdown ("More detail") toggles; a numbered section only ever opens.
    if (entry.plain || opening) entry.el.querySelector<HTMLButtonElement>('button')?.click()
    if (opening) window.setTimeout(() => entry.el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
  }
  return (
    <nav aria-label="In this answer" className="hidden rounded-2xl border border-slate-200 bg-white p-3 xl:sticky xl:top-4 xl:block dark:border-slate-800 dark:bg-slate-900">
      <div className="px-2 pb-2 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">In this answer</div>
      <ol className="space-y-0.5">
        {entries.flatMap((entry, i) => (entry.plain ? [] : [{ entry, i }])).map(({ entry, i }, n) => (
          <li key={i}>
            <button
              onClick={() => go(entry, i)}
              className={clsx(
                'flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] transition',
                active === i ? 'bg-indigo-50 font-semibold text-indigo-800 dark:bg-indigo-500/10 dark:text-indigo-200' : 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800',
              )}
            >
              <span className="w-5 shrink-0 font-display text-[13px] text-slate-400">{String(n + 1).padStart(2, '0')}</span>
              <span className="min-w-0 flex-1 leading-snug">
                {entry.title}
                {entry.meta && <span className="block truncate text-[11px] font-normal text-slate-400">{entry.meta}</span>}
              </span>
            </button>
          </li>
        ))}
      </ol>
      {entries.some((entry) => entry.plain) && (
        <div className="mt-1.5 border-t border-slate-100 pt-1.5 dark:border-slate-800">
          {entries.flatMap((entry, i) => (entry.plain ? [{ entry, i }] : [])).map(({ entry, i }) => (
            <button key={i} onClick={() => go(entry, i)} aria-expanded={entry.open} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-slate-700 transition hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800">
              <ChevronDown className={clsx('size-4 shrink-0 text-slate-400 transition-transform duration-300', entry.open && 'rotate-180')} />
              <span className="min-w-0 flex-1 leading-snug">
                {entry.title}
                {entry.meta && <span className="block truncate text-[11px] font-normal text-slate-400">{entry.meta}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </nav>
  )
}
