/**
 * Client initial-root creation and recovery surface (task 3.5).
 *
 * Submitting shows the real durable operation state and never fabricates
 * completion: the board reload only happens when the server reports the root
 * phase `draft`. Failures distinguish retryable evidence from unknown
 * outcomes; candidate Sessions are listed (metadata only) and adopted only
 * after an explicit user selection and confirmation.
 */
import * as React from 'react'
import type {
  RootCandidateDto,
  RootOperationDto,
  RootStateDto,
  StageDto,
} from '../../shared/remote/workflow.js'
import { healthKey, operationStateKey, phaseKey } from '../i18n.js'
import type { WorkflowClientApi } from '../workflow-api.js'
import {
  errorInfo,
  errorText,
  formatEpochMillis,
  makeIdempotencyKey,
  type ErrorInfo,
  type TranslateLike,
} from './ui-utils.js'

export interface RootCreateProps {
  readonly t: TranslateLike
  readonly api: WorkflowClientApi
  readonly workflowId: string
  readonly workspaceId: string
  readonly stages: readonly StageDto[]
  readonly rootState: RootStateDto | null
  readonly onStateChange: (state: RootStateDto) => void
  readonly onRootReady: () => void
}

type Busy = 'idle' | 'submitting' | 'retrying' | 'reconciling' | 'candidates' | 'adopting'

function stageLabelKey(stage: string | null): string {
  return stage === null ? '—' : `provisionStage_${stage}`
}

function operationSummary(t: TranslateLike, operation: RootOperationDto): React.ReactElement {
  return (
    <dl className="dfc-rows" data-testid="dfc-root-operation">
      <div className="dfc-row">
        <dt className="dfc-row-label">{t('rootOperationState')}</dt>
        <dd
          className="dfc-row-value"
          data-testid="dfc-root-operation-state"
          data-op-state={operation.state ?? 'none'}
        >
          {t(operationStateKey(operation.state))}
        </dd>
      </div>
      <div className="dfc-row">
        <dt className="dfc-row-label">{t('rootOperationStage')}</dt>
        <dd className="dfc-row-value">
          {operation.stage === null ? '—' : t(stageLabelKey(operation.stage))}
        </dd>
      </div>
      {operation.lastErrorCode !== null ? (
        <div className="dfc-row">
          <dt className="dfc-row-label">{t('rootLastError')}</dt>
          <dd className="dfc-row-value">
            <span data-testid="dfc-root-last-error" role="alert">
              {errorText(t, operation.lastErrorCode, operation.lastErrorParams)}
            </span>
          </dd>
        </div>
      ) : null}
    </dl>
  )
}

export function RootCreate({
  t,
  api,
  workflowId,
  workspaceId,
  stages,
  rootState,
  onStateChange,
  onRootReady,
}: RootCreateProps): React.ReactElement {
  const [title, setTitle] = React.useState<string>('')
  const [goal, setGoal] = React.useState<string>('')
  const [constraintsText, setConstraintsText] = React.useState<string>('')
  const [stageId, setStageId] = React.useState<string>('')
  const [busy, setBusy] = React.useState<Busy>('idle')
  const [error, setError] = React.useState<ErrorInfo | null>(null)
  const [localErrorKey, setLocalErrorKey] = React.useState<string | null>(null)
  const [candidates, setCandidates] = React.useState<readonly RootCandidateDto[] | null>(null)
  const [selectedCandidate, setSelectedCandidate] = React.useState<string | null>(null)
  const [confirmNotCreated, setConfirmNotCreated] = React.useState<boolean>(false)
  const createKeyRef = React.useRef<string>(makeIdempotencyKey('create-root'))
  const retryKeyRef = React.useRef<string>(makeIdempotencyKey('retry-root'))
  const adoptKeyRef = React.useRef<string>(makeIdempotencyKey('adopt-root'))

  const hasRoot = rootState !== null && rootState.root !== null
  const ready = rootState?.ready === true
  const operation = rootState?.operation ?? null
  const recovery = rootState?.recovery ?? {
    inProgress: false,
    retry: 'none' as const,
    resumeKnownSession: false,
    adoptable: false,
  }

  const applyState = (state: RootStateDto): void => {
    onStateChange(state)
    if (state.ready) {
      retryKeyRef.current = makeIdempotencyKey('retry-root')
      adoptKeyRef.current = makeIdempotencyKey('adopt-root')
      setCandidates(null)
      setSelectedCandidate(null)
      setConfirmNotCreated(false)
      onRootReady()
    }
  }

  const submit = async (): Promise<void> => {
    if (busy !== 'idle') return
    setError(null)
    setLocalErrorKey(null)
    if (title.trim().length === 0) {
      setLocalErrorKey('validationTitle')
      return
    }
    if (goal.trim().length === 0) {
      setLocalErrorKey('validationGoal')
      return
    }
    const constraints = constraintsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
    setBusy('submitting')
    try {
      const state = await api.createRoot({
        workflowId,
        workspaceId,
        idempotencyKey: createKeyRef.current,
        title,
        goal,
        constraints,
        stageId: stageId === '' ? null : stageId,
      })
      createKeyRef.current = makeIdempotencyKey('create-root')
      applyState(state)
    } catch (caught) {
      setError(errorInfo(caught))
    } finally {
      setBusy('idle')
    }
  }

  const reconcile = async (): Promise<void> => {
    if (busy !== 'idle') return
    setBusy('reconciling')
    setError(null)
    try {
      const state = await api.reconcileRoot({ workflowId, workspaceId })
      applyState(state)
    } catch (caught) {
      setError(errorInfo(caught))
    } finally {
      setBusy('idle')
    }
  }

  const retry = async (confirm: boolean): Promise<void> => {
    if (busy !== 'idle' || rootState?.root == null) return
    setBusy('retrying')
    setError(null)
    try {
      const state = await api.retryRoot({
        workflowId,
        workspaceId,
        nodeId: rootState.root.nodeId,
        idempotencyKey: retryKeyRef.current,
        confirmNotCreated: confirm,
      })
      retryKeyRef.current = makeIdempotencyKey('retry-root')
      applyState(state)
    } catch (caught) {
      setError(errorInfo(caught))
    } finally {
      setBusy('idle')
    }
  }

  const loadCandidates = async (): Promise<void> => {
    if (busy !== 'idle') return
    setBusy('candidates')
    setError(null)
    setSelectedCandidate(null)
    try {
      const result = await api.listRootCandidates({ workflowId, workspaceId })
      setCandidates(result.candidates)
    } catch (caught) {
      setError(errorInfo(caught))
    } finally {
      setBusy('idle')
    }
  }

  const adopt = async (): Promise<void> => {
    if (busy !== 'idle' || rootState?.root == null || selectedCandidate === null) return
    setBusy('adopting')
    setError(null)
    try {
      const state = await api.adoptRootCandidate({
        workflowId,
        workspaceId,
        nodeId: rootState.root.nodeId,
        candidateSessionId: selectedCandidate,
        idempotencyKey: adoptKeyRef.current,
      })
      adoptKeyRef.current = makeIdempotencyKey('adopt-root')
      setCandidates(null)
      setSelectedCandidate(null)
      applyState(state)
    } catch (caught) {
      setError(errorInfo(caught))
    } finally {
      setBusy('idle')
    }
  }

  if (!hasRoot) {
    return (
      <section className="dfc-card" data-testid="dfc-root-create" aria-label={t('rootWizardTitle')}>
        <h3 className="dfc-card-title">{t('rootWizardTitle')}</h3>
        <p className="dfc-muted">{t('rootWizardHint')}</p>
        <label className="dfc-field">
          <span className="dfc-field-label">{t('rootTitleLabel')}</span>
          <input
            type="text"
            className="dfc-input"
            data-testid="dfc-root-title"
            maxLength={200}
            value={title}
            onChange={(event) => {
              createKeyRef.current = makeIdempotencyKey('create-root')
              setTitle(event.target.value)
            }}
          />
        </label>
        <label className="dfc-field">
          <span className="dfc-field-label">{t('rootGoalLabel')}</span>
          <textarea
            className="dfc-input dfc-textarea"
            data-testid="dfc-root-goal"
            rows={3}
            maxLength={4000}
            value={goal}
            onChange={(event) => {
              createKeyRef.current = makeIdempotencyKey('create-root')
              setGoal(event.target.value)
            }}
          />
        </label>
        <label className="dfc-field">
          <span className="dfc-field-label">{t('rootConstraintsLabel')}</span>
          <textarea
            className="dfc-input dfc-textarea"
            data-testid="dfc-root-constraints"
            rows={2}
            value={constraintsText}
            onChange={(event) => {
              createKeyRef.current = makeIdempotencyKey('create-root')
              setConstraintsText(event.target.value)
            }}
          />
        </label>
        <label className="dfc-field">
          <span className="dfc-field-label">{t('rootStageLabel')}</span>
          <select
            className="dfc-input"
            data-testid="dfc-root-stage"
            value={stageId}
            onChange={(event) => {
              createKeyRef.current = makeIdempotencyKey('create-root')
              setStageId(event.target.value)
            }}
          >
            <option value="">{t('rootNoStage')}</option>
            {stages.map((stage) => (
              <option key={stage.stageId} value={stage.stageId}>
                {stage.name}
              </option>
            ))}
          </select>
        </label>
        {localErrorKey !== null ? (
          <p className="dfc-error" role="alert" data-testid="dfc-root-local-error">
            {t(localErrorKey)}
          </p>
        ) : null}
        {error !== null ? (
          <p
            className="dfc-error"
            role="alert"
            data-testid="dfc-root-error"
            data-error-code={error.code}
          >
            {errorText(t, error)}
          </p>
        ) : null}
        <div className="dfc-form-actions">
          <button
            type="button"
            className="dfc-button dfc-button-primary"
            data-testid="dfc-root-submit"
            disabled={busy !== 'idle'}
            onClick={() => void submit()}
          >
            {busy === 'submitting' ? t('rootSubmitting') : t('rootSubmit')}
          </button>
          {busy === 'submitting' ? (
            <span className="dfc-muted" data-testid="dfc-root-progress" role="status">
              {t('rootProgress')}
            </span>
          ) : null}
        </div>
      </section>
    )
  }

  const root = rootState.root
  const inProgress = busy === 'submitting' || busy === 'retrying' || recovery.inProgress
  return (
    <section
      className="dfc-card"
      data-testid="dfc-root-status"
      data-root-ready={ready ? 'true' : 'false'}
      data-root-phase={root.phase}
      data-root-retry={recovery.retry}
      aria-label={t('rootWizardTitle')}
    >
      <h3 className="dfc-card-title">{t('rootWizardTitle')}</h3>
      <dl className="dfc-rows">
        <div className="dfc-row">
          <dt className="dfc-row-label">{t('rootTitleLabel')}</dt>
          <dd className="dfc-row-value">{root.title}</dd>
        </div>
        <div className="dfc-row">
          <dt className="dfc-row-label">{t('phaseLabel')}</dt>
          <dd className="dfc-row-value" data-testid="dfc-root-phase">
            {t(phaseKey(root.phase))}
          </dd>
        </div>
        <div className="dfc-row">
          <dt className="dfc-row-label">{t('healthLabel')}</dt>
          <dd className="dfc-row-value">{t(healthKey(root.health))}</dd>
        </div>
      </dl>
      {operation !== null ? operationSummary(t, operation) : null}
      {ready ? (
        <p className="dfc-status-ok" role="status" data-testid="dfc-root-ready">
          {t('rootReady')}
        </p>
      ) : (
        <div className="dfc-root-recovery">
          {inProgress ? (
            <p className="dfc-muted" role="status" data-testid="dfc-root-in-progress">
              {t('rootProgress')}
            </p>
          ) : (
            <p className="dfc-muted" role="alert" data-testid="dfc-root-not-ready">
              {recovery.retry === 'confirm_not_created' || recovery.adoptable
                ? t('rootRecoveryRequired')
                : t('rootFailed')}
            </p>
          )}
          {recovery.resumeKnownSession ? (
            <p className="dfc-muted" data-testid="dfc-root-known-evidence">
              {t('rootSessionEvidence')}
            </p>
          ) : null}
          {recovery.retry === 'confirm_not_created' ? (
            <p className="dfc-muted">{t('rootConfirmHint')}</p>
          ) : null}
          <div className="dfc-form-actions">
            {recovery.retry === 'direct' || recovery.retry === 'confirm_not_created' ? (
              recovery.retry === 'direct' ? (
                <button
                  type="button"
                  className="dfc-button dfc-button-primary"
                  data-testid="dfc-root-retry"
                  disabled={busy !== 'idle' || recovery.inProgress}
                  onClick={() => void retry(false)}
                >
                  {busy === 'retrying' ? t('rootRetrying') : t('rootRetryDirect')}
                </button>
              ) : (
                <>
                  <label className="dfc-checkbox">
                    <input
                      type="checkbox"
                      data-testid="dfc-root-confirm-not-created"
                      checked={confirmNotCreated}
                      onChange={(event) => {
                        retryKeyRef.current = makeIdempotencyKey('retry-root')
                        setConfirmNotCreated(event.target.checked)
                      }}
                    />
                    {t('rootRetryNeedsConfirm')}
                  </label>
                  <button
                    type="button"
                    className="dfc-button dfc-button-primary"
                    data-testid="dfc-root-retry"
                    disabled={busy !== 'idle' || !confirmNotCreated || recovery.inProgress}
                    onClick={() => void retry(true)}
                  >
                    {busy === 'retrying' ? t('rootRetrying') : t('rootRetryConfirm')}
                  </button>
                </>
              )
            ) : null}
            {recovery.adoptable ? (
              <button
                type="button"
                className="dfc-button"
                data-testid="dfc-root-find-candidates"
                disabled={busy !== 'idle'}
                onClick={() => void loadCandidates()}
              >
                {busy === 'candidates' ? t('rootLoadingCandidates') : t('rootCheckCandidates')}
              </button>
            ) : null}
            <button
              type="button"
              className="dfc-button"
              data-testid="dfc-root-reconcile"
              disabled={busy !== 'idle'}
              onClick={() => void reconcile()}
            >
              {busy === 'reconciling' ? t('rootReconciling') : t('rootReconcile')}
            </button>
          </div>
          {candidates !== null ? (
            <div className="dfc-candidates" data-testid="dfc-root-candidates">
              <p className="dfc-muted">{t('rootCandidatesHint')}</p>
              {candidates.length === 0 ? (
                <p className="dfc-muted" data-testid="dfc-root-no-candidates">
                  {t('rootNoCandidates')}
                </p>
              ) : (
                <>
                  <ul className="dfc-candidate-list">
                    {candidates.map((candidate) => (
                      <li key={candidate.sessionId} className="dfc-candidate">
                        <label className="dfc-radio">
                          <input
                            type="radio"
                            name="dfc-root-candidate"
                            data-testid={`dfc-root-candidate-${candidate.sessionId}`}
                            checked={selectedCandidate === candidate.sessionId}
                            onChange={() => {
                              adoptKeyRef.current = makeIdempotencyKey('adopt-root')
                              setSelectedCandidate(candidate.sessionId)
                            }}
                          />
                          <span>{t('rootCandidateLabel', { id: candidate.sessionId })}</span>
                        </label>
                        <span className="dfc-candidate-meta">
                          {candidate.running
                            ? `▶ ${t('rootCandidateRunning')}`
                            : `Ⅱ ${t('nativeStatus_idle')}`}{' '}
                          · {candidate.blank ? t('rootCandidateBlank') : '—'} ·{' '}
                          {candidate.agentAvailable
                            ? t('rootCandidateAgent')
                            : t('nativeStatus_cold')}{' '}
                          · {formatEpochMillis(candidate.updatedAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="dfc-form-actions">
                    <button
                      type="button"
                      className="dfc-button dfc-button-primary"
                      data-testid="dfc-root-adopt"
                      disabled={busy !== 'idle' || selectedCandidate === null}
                      onClick={() => void adopt()}
                    >
                      {busy === 'adopting' ? t('rootAdopting') : t('rootAdopt')}
                    </button>
                    <button
                      type="button"
                      className="dfc-button"
                      data-testid="dfc-root-hide-candidates"
                      disabled={busy !== 'idle'}
                      onClick={() => {
                        setCandidates(null)
                        setSelectedCandidate(null)
                      }}
                    >
                      {t('rootRejectCandidates')}
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : null}
        </div>
      )}
      {error !== null ? (
        <p
          className="dfc-error"
          role="alert"
          data-testid="dfc-root-error"
          data-error-code={error.code}
        >
          {errorText(t, error)}
        </p>
      ) : null}
    </section>
  )
}
