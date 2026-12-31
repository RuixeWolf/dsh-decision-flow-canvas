# Spec Delta

## MODIFIED Requirements

### Requirement: Evidence-based capability reporting

能力报告 SHALL 记录被实际验证的 DSH Desktop 版本，并将每项能力标为 yes、partial、no 或 unknown。`yes` MUST 只用于已在报告所指目标版本实际执行、且在该报告声明的已测试范围内成立的能力，并 MUST 在 `limits` 保留验证范围与限制。未在目标版本执行的能力 MUST 保持 unknown 或 partial；历史 rc.1 证据 MUST NOT 被表述为 rc.2 证据。

#### Scenario: Capability report records the tested host and limitations

- **WHEN** the rc.2 capability report is produced after the required revalidation
- **THEN** it identifies DSH 0.4.0-rc.2 and marks safe-boundary Fork as partial with its limitation recorded

#### Scenario: Untested capability is not promoted

- **WHEN** a capability has no executed evidence on the recorded target version
- **THEN** its status remains unknown or partial and the report makes no compatibility claim for it

#### Scenario: Limited capability is not reported as yes

- **WHEN** only native jump is verified for conversation integration and embedding is not
- **THEN** native jump may be yes within its recorded scope while embedded conversation is not reported as yes

#### Scenario: Historical evidence stays scoped

- **WHEN** the capability report cites the earlier rc.1 runtime probe
- **THEN** that evidence is labelled as historical rc.1 evidence and is not used alone to claim rc.2 support
