/**
 * Plugin-graph settings section: a read-only force-directed relationship view
 * over the client plugin tree. Two edge families — inject dependencies (from
 * the boot manifest) and slot relations (declaredBy / registrants, from the
 * live slot ledger) — are assembled into one visual graph by the pure builder
 * in graph-model.ts and rendered by the self-contained ForceGraph canvas
 * (drag, pan, zoom, hover). The section owns no store and subscribes to
 * nothing: `build` is a synchronous snapshot the component re-reads on mount
 * and on the refresh affordance.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PluginGraphKey } from './locales.ts'
import { buildVisualGraph, findGraphNodes, shortName, stepGraphMatch, type PluginGraphModel } from './graph-model.ts'
import { ForceGraph, type ForceGraphNode, type ForceGraphEdge } from './ForceGraph.tsx'
import css from './PluginGraphSection.module.css'

/** Registration-side business face for the section. */
export interface PluginGraphSectionInjected {
  /** Build a fresh graph snapshot from the boot manifest and the slot ledger. */
  build: () => PluginGraphModel
}

/** Props the renderer binds for the section. */
export type PluginGraphSectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'settings.pluginGraph'>
  & InjectFace<PluginGraphSectionInjected>

/** Render the plugin-graph settings page. */
export function PluginGraphSection({ t, build }: PluginGraphSectionProps): ReactNode {
  const [graph, setGraph] = useState<PluginGraphModel | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [focus, setFocus] = useState<{ id: string | null }>({ id: null })
  const section = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const option = useRef<HTMLButtonElement>(null)
  const listId = useId()

  const select = (id: string): void => {
    setFocus({ id })
    setOpen(false)
  }
  const reset = useCallback(() => {
    setFocus({ id: null })
    setQuery('')
    setOpen(false)
  }, [])

  useEffect(() => {
    setGraph(build())
  }, [build, refresh])

  useEffect(() => {
    if (!expanded) return
    const trigger = document.activeElement
    close.current?.focus()
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
      if (trigger instanceof HTMLElement) trigger.focus()
    }
  }, [expanded])

  // Route shortcuts to one graph only. Never intercept typing in other controls.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== '/' && event.key !== 'Escape') return
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
      const target = event.target
      if (!(target instanceof Element) || !input.current) return
      if (target !== input.current && target.closest('input, textarea, select, [contenteditable]')) return
      const owner = document.querySelector('[data-plugin-graph] [aria-modal="true"]')?.closest('[data-plugin-graph]')
        ?? (target === document.body ? document.querySelector('[data-plugin-graph]') : target.closest('[data-plugin-graph]'))
      if (owner !== section.current) return
      if (event.key === '/') {
        if (target === input.current) return
        input.current.focus()
        input.current.select()
      } else if (query || focus.id !== null) reset()
      else if (expanded) setExpanded(false)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [expanded, focus.id, query, reset])

  const header = (key: PluginGraphKey): string => t(key)

  const visual = useMemo(() => graph === null ? null : buildVisualGraph(graph), [graph])
  const nodes: ForceGraphNode[] = visual?.nodes ?? []
  const edges: ForceGraphEdge[] = visual?.edges ?? []
  const matches = useMemo(() => findGraphNodes(visual?.nodes ?? [], query), [visual, query])
  const index = matches.findIndex(node => node.id === focus.id)
  const showList = open && query.trim() !== ''

  useEffect(() => {
    if (focus.id !== null && !visual?.nodes.some(node => node.id === focus.id)) setFocus({ id: null })
  }, [visual, focus.id])

  useEffect(() => {
    if (showList) option.current?.scrollIntoView({ block: 'nearest' })
  }, [showList, index])

  const search = (
    <div className={css.toolbar}>
      <div className={css.search}>
        <input
          ref={input}
          role="combobox"
          aria-label={header('search')}
          placeholder={header('search')}
          aria-keyshortcuts="/"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={showList ? listId : undefined}
          aria-activedescendant={showList && index >= 0 ? `${listId}-${index}` : undefined}
          value={query}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={event => {
            setQuery(event.currentTarget.value)
            if (focus.id !== null) setFocus({ id: null })
            setOpen(true)
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
            if (!['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return
            event.preventDefault()
            const id = stepGraphMatch(matches, focus.id, event.key === 'ArrowUp' ? -1 : 1)
            if (id !== null) setFocus({ id })
            setOpen(event.key !== 'Enter')
          }}
        />
        <span className={css.counter} aria-live="polite">
          {!query.trim() ? '/' : index < 0 ? matches.length : `${index + 1} / ${matches.length}`}
        </span>
        {showList && (
          <div id={listId} role="listbox" aria-label={header('search')} className={css.results}>
            {matches.length === 0 && <p className={css.status}>{header('noMatches')}</p>}
            {matches.map((node, i) => (
              <button
                type="button" role="option" key={node.id} id={`${listId}-${i}`}
                ref={i === index ? option : undefined}
                aria-selected={i === index}
                tabIndex={-1}
                onMouseDown={event => event.preventDefault()}
                onClick={() => select(node.id)}
              >
                <span>{header(node.kind === 'slot' ? 'infoSlot' : 'infoPlugin')}</span>
                <code title={node.id}>{node.id}</code>
                <span>{header('degree')} {node.degree}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <button type="button" className={css.refresh} onClick={reset}>{header('reset')}</button>
    </div>
  )

  // Koishi-style hover info box: label row plus the node's relationship facts.
  const renderInfo = (node: ForceGraphNode): ReactNode => {
    const row = (key: PluginGraphKey, values: string[] | undefined): ReactNode => (
      <p className={css.infoRow}>
        <span>{header(key)}</span>
        {values === undefined || values.length === 0
          ? <code className={css.infoEmpty}>{header('infoNone')}</code>
          : <code>{values.map(shortName).join('、')}</code>}
      </p>
    )
    return (
      <div>
        <h4 className={css.infoTitle}>{header(node.kind === 'slot' ? 'infoSlot' : 'infoPlugin')}：{node.id === focus.id ? node.id : node.label}</h4>
        {node.kind === 'slot' ? (
          <>
            {row('infoDeclaredBy', node.declaredBy === undefined ? [] : [node.declaredBy])}
            {row('infoRegistrants', node.registrants)}
          </>
        ) : (
          <>
            {row('infoDependencies', node.dependencies)}
            {row('infoDependents', node.dependents)}
          </>
        )}
      </div>
    )
  }

  return (
    <div ref={section} className={css.section} data-plugin-graph="">
      <h2 className={css.heading}>{header('title')}</h2>
      <p className={css.intro}>{header('intro')}</p>
      {graph === null ? <p className={css.status}>{header('empty')}</p> : (
        <>
          <div className={css.countLine}>
            <span data-plugin-count={graph.plugins.length}>{graph.plugins.length} {header('pluginCount')}</span>
            <button type="button" className={css.refresh} onClick={() => { setRefresh(value => value + 1) }}>↻</button>
          </div>

          {nodes.length === 0 ? <p className={css.status}>{header('empty')}</p> : (
            <>
              {!expanded && search}
              <ForceGraph
                nodes={nodes}
                edges={edges}
                focus={focus}
                onSelect={select}
                renderInfo={renderInfo}
                onExpand={() => setExpanded(true)}
                expandLabel={header('expand')}
              />
              <ul className={css.legend}>
                <li><span className={`${css.swatch} ${css.swatchPlugin}`} aria-hidden="true" />{header('legendPlugin')}</li>
                <li><span className={`${css.swatch} ${css.swatchSlot}`} aria-hidden="true" />{header('legendSlot')}</li>
                <li><span className={css.swatchInject} aria-hidden="true" />{header('legendInject')}</li>
                <li><span className={css.swatchDeclares} aria-hidden="true" />{header('legendDeclares')}</li>
                <li><span className={css.swatchRegisters} aria-hidden="true" />{header('legendRegisters')}</li>
              </ul>
              <p className={css.hint}>{header('hint')}</p>
            </>
          )}
        </>
      )}

      {expanded && (
        <div
          className={css.modalBackdrop}
          onClick={event => { if (event.target === event.currentTarget) setExpanded(false) }}
        >
          <div className={css.modal} role="dialog" aria-modal="true" aria-label={header('title')}>
            <button type="button" ref={close} className={css.modalClose} aria-label={header('close')} onClick={() => setExpanded(false)}>
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
            {search}
            <ForceGraph nodes={nodes} edges={edges} focus={focus} onSelect={select} renderInfo={renderInfo} height="100%" />
          </div>
        </div>
      )}
    </div>
  )
}
