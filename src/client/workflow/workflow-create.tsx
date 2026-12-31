/**
 * Two-step workflow creation (task 2.4).
 *
 * Step 1 collects location and minimal metadata; `beginWorkflowCreation`
 * records an unpublished draft intent and returns the exact planned work root.
 * Step 2 shows that root and only `confirmWorkflowCreation` writes files. A
 * cancelled confirmation never calls confirm; editing the form rotates the
 * idempotency key so a different payload cannot collide with an earlier one.
 */
import * as React from 'react'
import type {
  ConfirmWorkflowCreationResult,
  WorkflowCreationPlanDto,
  WorkspaceOptionDto,
} from '../../shared/remote/workflow.js'
import type { GateMode } from '../../shared/vocabulary.js'
import { gateModeKey, type ClientMessageKey } from '../i18n.js'
import type { WorkflowClientApi } from '../workflow-api.js'
import {
  errorInfo,
  errorText,
  makeIdempotencyKey,
  type ErrorInfo,
  type TranslateLike,
} from './ui-utils.js'

export interface WorkflowCreateProps {
  readonly t: TranslateLike
  readonly api: WorkflowClientApi
  readonly workspaceOptions: readonly WorkspaceOptionDto[]
  readonly pickDirectory?: (() => Promise<string | null>) | undefined
  readonly onWorkspaceRegistered: (option: WorkspaceOptionDto) => void
  readonly onCreated: (result: ConfirmWorkflowCreationResult) => void
  readonly onCancel: () => void
}

type Busy = 'idle' | 'picking' | 'previewing' | 'confirming'

function validateStageNames(stages: readonly string[]): ClientMessageKey | null {
  for (const stage of stages) {
    if (stage.trim().length === 0) return 'validationStageEmpty'
  }
  const seen = new Set<string>()
  for (const stage of stages) {
    const key = stage.trim().normalize('NFC').toLowerCase()
    if (seen.has(key)) return 'validationStageDuplicate'
    seen.add(key)
  }
  return null
}

export function WorkflowCreate({
  t,
  api,
  workspaceOptions,
  pickDirectory,
  onWorkspaceRegistered,
  onCreated,
  onCancel,
}: WorkflowCreateProps): React.ReactElement {
  const [mode, setMode] = React.useState<'form' | 'confirm'>('form')
  const [workspaceId, setWorkspaceId] = React.useState<string>('')
  const [locationMode, setLocationMode] = React.useState<'existing' | 'dedicated'>('existing')
  const [title, setTitle] = React.useState<string>('')
  const [description, setDescription] = React.useState<string>('')
  const [implementationMode, setImplementationMode] = React.useState<GateMode>('manual')
  const [acceptanceMode, setAcceptanceMode] = React.useState<GateMode>('manual')
  const [stages, setStages] = React.useState<readonly string[]>([])
  const [extraOptions, setExtraOptions] = React.useState<readonly WorkspaceOptionDto[]>([])
  const [busy, setBusy] = React.useState<Busy>('idle')
  const [error, setError] = React.useState<ErrorInfo | null>(null)
  const [localError, setLocalError] = React.useState<ClientMessageKey | null>(null)
  const [plan, setPlan] = React.useState<WorkflowCreationPlanDto | null>(null)
  const keyRef = React.useRef<string>(makeIdempotencyKey('create-workflow'))

  const rotateKey = (): void => {
    keyRef.current = makeIdempotencyKey('create-workflow')
  }
  const options = React.useMemo<readonly WorkspaceOptionDto[]>(() => {
    const merged = [...workspaceOptions]
    for (const option of extraOptions) {
      if (!merged.some((existing) => existing.workspaceId === option.workspaceId))
        merged.push(option)
    }
    return merged
  }, [workspaceOptions, extraOptions])
  const selectedOption = options.find((option) => option.workspaceId === workspaceId)

  const updateTitle = (value: string): void => {
    rotateKey()
    setTitle(value)
  }
  const updateDescription = (value: string): void => {
    rotateKey()
    setDescription(value)
  }
  const updateStages = (next: readonly string[]): void => {
    rotateKey()
    setStages(next)
  }
  const updateGate = (setter: (value: GateMode) => void, value: GateMode): void => {
    rotateKey()
    setter(value)
  }

  const pickDedicatedFolder = async (): Promise<void> => {
    if (pickDirectory === undefined) {
      setLocalError('directoryPickerUnavailable')
      return
    }
    setBusy('picking')
    setLocalError(null)
    setError(null)
    try {
      const directory = await pickDirectory()
      if (directory === null) return
      const registered = await api.registerWorkspaceFolder({ directory, title: null })
      const option = {
        workspaceId: registered.workspaceId,
        title: registered.title,
        mainDirectory: registered.mainDirectory,
      }
      setExtraOptions((current) =>
        current.some((existing) => existing.workspaceId === option.workspaceId)
          ? current
          : [...current, option]
      )
      onWorkspaceRegistered(option)
      rotateKey()
      setWorkspaceId(registered.workspaceId)
    } catch (caught) {
      setError(errorInfo(caught))
    } finally {
      setBusy('idle')
    }
  }

  const buildPayload = () => ({
    idempotencyKey: keyRef.current,
    workspaceId,
    title,
    description,
    implementationMode,
    acceptanceMode,
    stages: [...stages],
  })

  const preview = async (): Promise<void> => {
    if (busy !== 'idle') return
    setLocalError(null)
    setError(null)
    if (workspaceId.length === 0 || selectedOption === undefined) {
      setLocalError('workspaceRequired')
      return
    }
    if (title.trim().length === 0) {
      setLocalError('validationTitle')
      return
    }
    const stageProblem = validateStageNames(stages)
    if (stageProblem !== null) {
      setLocalError(stageProblem)
      return
    }
    setBusy('previewing')
    try {
      const result = await api.beginWorkflowCreation(buildPayload())
      setPlan(result)
      setMode('confirm')
    } catch (caught) {
      setError(errorInfo(caught))
    } finally {
      setBusy('idle')
    }
  }

  const confirm = async (): Promise<void> => {
    if (busy !== 'idle' || plan === null) return
    setBusy('confirming')
    setError(null)
    try {
      const result = await api.confirmWorkflowCreation({ token: plan.token })
      onCreated(result)
    } catch (caught) {
      setError(errorInfo(caught))
    } finally {
      setBusy('idle')
    }
  }

  if (mode === 'confirm' && plan !== null) {
    return (
      <section className="dfc-card" data-testid="dfc-create-confirm" aria-label={t('confirmTitle')}>
        <h3 className="dfc-card-title">{t('confirmTitle')}</h3>
        <p className="dfc-muted">{t('confirmHint')}</p>
        <dl className="dfc-rows">
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('workspaceLabel')}</dt>
            <dd className="dfc-row-value">
              {plan.workspaceTitle ?? plan.workspaceId} <code>{plan.workspaceId}</code>
            </dd>
          </div>
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('workRoot')}</dt>
            <dd className="dfc-row-value">
              <code data-testid="dfc-planned-work-root">{plan.workRoot}</code>
            </dd>
          </div>
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('titleLabel')}</dt>
            <dd className="dfc-row-value">{plan.title}</dd>
          </div>
          {plan.description.length > 0 ? (
            <div className="dfc-row">
              <dt className="dfc-row-label">{t('descriptionLabel')}</dt>
              <dd className="dfc-row-value">{plan.description}</dd>
            </div>
          ) : null}
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('implModeLabel')}</dt>
            <dd className="dfc-row-value">{t(gateModeKey(plan.implementationMode))}</dd>
          </div>
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('acceptanceModeLabel')}</dt>
            <dd className="dfc-row-value">{t(gateModeKey(plan.acceptanceMode))}</dd>
          </div>
          <div className="dfc-row">
            <dt className="dfc-row-label">{t('stagesLabel')}</dt>
            <dd className="dfc-row-value">
              {plan.stages.length === 0 ? t('noStages') : plan.stages.join(' → ')}
            </dd>
          </div>
        </dl>
        {localError !== null ? (
          <p className="dfc-error" role="alert">
            {t(localError)}
          </p>
        ) : null}
        {error !== null ? (
          <p
            className="dfc-error"
            role="alert"
            data-testid="dfc-create-error"
            data-error-code={error.code}
          >
            {t('creationFailed')}: {errorText(t, error)}
          </p>
        ) : null}
        <div className="dfc-form-actions">
          <button
            type="button"
            className="dfc-button dfc-button-primary"
            data-testid="dfc-confirm-create"
            disabled={busy !== 'idle'}
            onClick={() => void confirm()}
          >
            {busy === 'confirming' ? t('creating') : t('confirmCreate')}
          </button>
          <button
            type="button"
            className="dfc-button"
            data-testid="dfc-back-to-form"
            disabled={busy !== 'idle'}
            onClick={() => {
              setMode('form')
              setError(null)
            }}
          >
            {t('backToForm')}
          </button>
        </div>
      </section>
    )
  }

  return (
    <section className="dfc-card" data-testid="dfc-create-form" aria-label={t('createTitle')}>
      <div className="dfc-section-head">
        <div>
          <h3 className="dfc-card-title">{t('createTitle')}</h3>
          <p className="dfc-muted">{t('createSubtitle')}</p>
        </div>
        <button
          type="button"
          className="dfc-button"
          data-testid="dfc-create-cancel"
          onClick={onCancel}
        >
          {t('cancel')}
        </button>
      </div>

      <fieldset className="dfc-fieldset">
        <legend className="dfc-field-label">{t('locationSection')}</legend>
        <div className="dfc-radio-row">
          <label className="dfc-radio">
            <input
              type="radio"
              name="dfc-location-mode"
              checked={locationMode === 'existing'}
              onChange={() => setLocationMode('existing')}
            />
            {t('locationExisting')}
          </label>
          <label className="dfc-radio">
            <input
              type="radio"
              name="dfc-location-mode"
              checked={locationMode === 'dedicated'}
              onChange={() => setLocationMode('dedicated')}
            />
            {t('locationDedicated')}
          </label>
        </div>
        {locationMode === 'dedicated' ? (
          <div className="dfc-dedicated-row">
            <button
              type="button"
              className="dfc-button"
              data-testid="dfc-pick-folder"
              disabled={busy !== 'idle'}
              onClick={() => void pickDedicatedFolder()}
            >
              {busy === 'picking' ? t('pickingFolder') : t('chooseFolder')}
            </button>
            <span className="dfc-muted">{t('dedicatedHint')}</span>
          </div>
        ) : null}
        <label className="dfc-field">
          <span className="dfc-field-label">{t('chooseWorkspace')}</span>
          <select
            className="dfc-input"
            aria-label={t('workspaceSelectLabel')}
            data-testid="dfc-workspace-select"
            value={workspaceId}
            onChange={(event) => {
              rotateKey()
              setWorkspaceId(event.target.value)
            }}
          >
            <option value="">—</option>
            {options.map((option) => (
              <option key={option.workspaceId} value={option.workspaceId}>
                {(option.title ?? option.workspaceId) + ` — ${option.mainDirectory}`}
              </option>
            ))}
          </select>
        </label>
        {options.length === 0 ? (
          <p className="dfc-muted" data-testid="dfc-no-workspaces">
            {t('noWorkspacesAvailable')}
          </p>
        ) : null}
      </fieldset>

      <label className="dfc-field">
        <span className="dfc-field-label">{t('titleLabel')}</span>
        <input
          type="text"
          className="dfc-input"
          data-testid="dfc-create-title"
          placeholder={t('titlePlaceholder')}
          maxLength={200}
          value={title}
          onChange={(event) => updateTitle(event.target.value)}
        />
      </label>
      <label className="dfc-field">
        <span className="dfc-field-label">{t('descriptionLabel')}</span>
        <textarea
          className="dfc-input dfc-textarea"
          data-testid="dfc-create-description"
          placeholder={t('descriptionPlaceholder')}
          maxLength={4000}
          rows={3}
          value={description}
          onChange={(event) => updateDescription(event.target.value)}
        />
      </label>
      <div className="dfc-gate-row">
        <label className="dfc-field">
          <span className="dfc-field-label">{t('implModeLabel')}</span>
          <select
            className="dfc-input"
            data-testid="dfc-create-impl-mode"
            value={implementationMode}
            onChange={(event) => updateGate(setImplementationMode, event.target.value as GateMode)}
          >
            <option value="manual">{t('gate_manual')}</option>
            <option value="automatic">{t('gate_automatic')}</option>
          </select>
        </label>
        <label className="dfc-field">
          <span className="dfc-field-label">{t('acceptanceModeLabel')}</span>
          <select
            className="dfc-input"
            data-testid="dfc-create-acceptance-mode"
            value={acceptanceMode}
            onChange={(event) => updateGate(setAcceptanceMode, event.target.value as GateMode)}
          >
            <option value="manual">{t('gate_manual')}</option>
            <option value="automatic">{t('gate_automatic')}</option>
          </select>
        </label>
      </div>

      <fieldset className="dfc-fieldset">
        <legend className="dfc-field-label">{t('stagesSection')}</legend>
        {stages.length === 0 ? <p className="dfc-muted">{t('noStages')}</p> : null}
        <ol className="dfc-stage-list">
          {stages.map((stage, index) => (
            <li key={index} className="dfc-stage-row">
              <input
                type="text"
                className="dfc-input"
                aria-label={t('stageNumber', { index: index + 1 })}
                placeholder={t('stagePlaceholder')}
                maxLength={80}
                data-testid={`dfc-stage-input-${index}`}
                value={stage}
                onChange={(event) => {
                  const next = [...stages]
                  next[index] = event.target.value
                  updateStages(next)
                }}
              />
              <button
                type="button"
                className="dfc-icon-button"
                aria-label={t('moveStageUp', { index: index + 1 })}
                disabled={index === 0}
                onClick={() => {
                  if (index === 0) return
                  const next = [...stages]
                  const previous = next[index - 1] as string
                  next[index - 1] = next[index] as string
                  next[index] = previous
                  updateStages(next)
                }}
              >
                ↑
              </button>
              <button
                type="button"
                className="dfc-icon-button"
                aria-label={t('moveStageDown', { index: index + 1 })}
                disabled={index === stages.length - 1}
                onClick={() => {
                  if (index === stages.length - 1) return
                  const next = [...stages]
                  const following = next[index + 1] as string
                  next[index + 1] = next[index] as string
                  next[index] = following
                  updateStages(next)
                }}
              >
                ↓
              </button>
              <button
                type="button"
                className="dfc-icon-button"
                aria-label={t('removeStage', { index: index + 1 })}
                onClick={() => updateStages(stages.filter((_item, position) => position !== index))}
              >
                ✕
              </button>
            </li>
          ))}
        </ol>
        <button
          type="button"
          className="dfc-button"
          data-testid="dfc-add-stage"
          disabled={stages.length >= 20}
          onClick={() => updateStages([...stages, ''])}
        >
          {t('addStage')}
        </button>
      </fieldset>

      {localError !== null ? (
        <p className="dfc-error" role="alert" data-testid="dfc-create-local-error">
          {t(localError)}
        </p>
      ) : null}
      {error !== null ? (
        <p
          className="dfc-error"
          role="alert"
          data-testid="dfc-create-error"
          data-error-code={error.code}
        >
          {t('previewFailed')}: {errorText(t, error)}
        </p>
      ) : null}
      <div className="dfc-form-actions">
        <button
          type="button"
          className="dfc-button dfc-button-primary"
          data-testid="dfc-preview-create"
          disabled={busy !== 'idle'}
          onClick={() => void preview()}
        >
          {busy === 'previewing' ? t('previewing') : t('nextPreview')}
        </button>
      </div>
    </section>
  )
}
