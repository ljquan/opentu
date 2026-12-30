## ADDED Requirements
### Requirement: Canvas media requests show a supported cost estimate
The AI input bar SHALL show a pre-submit estimated total for canvas image and video generation when the selected provider pricing and request parameters define an unambiguous billing calculation. The estimate SHALL identify its calculation basis and SHALL NOT be presented as the guaranteed final charge. When pricing or required billing inputs are missing or ambiguous, the system SHALL state that the estimate is unavailable and SHALL keep generation available.

#### Scenario: Estimate a per-request image generation
- **GIVEN** the selected image route has a known per-request price
- **AND** the request's billable output count is known
- **WHEN** the user edits the model or generation count
- **THEN** the AI input bar shows the updated estimated total and its unit-price calculation basis

#### Scenario: Estimate a video with explicit duration
- **GIVEN** the selected video route has a known per-second price
- **AND** the selected video duration is explicit
- **WHEN** the user changes the duration or another supported billing parameter
- **THEN** the AI input bar shows the updated estimated total and its per-second calculation basis

#### Scenario: Pricing inputs cannot produce a reliable estimate
- **GIVEN** the selected route has missing pricing, tiered pricing with no determinable tier, automatic duration, or ambiguous billable count semantics
- **WHEN** the AI input bar renders the generation request
- **THEN** it indicates that the estimate is unavailable
- **AND** the user can still submit the generation request

#### Scenario: Provider price changes after estimate
- **GIVEN** an estimate is visible before submission
- **WHEN** the provider applies a different price or billing rule to the submitted request
- **THEN** the UI's estimate label makes clear that the displayed amount was not a guaranteed final charge

#### Scenario: Authenticated gateway quote
- **GIVEN** the generation provider supports POST /api/pricing/estimate
- **WHEN** the model or generation parameters change
- **THEN** the canvas uses the gateway total for the token's billing group and displays the returned assumptions
- **AND** immediately removes any previous quote until the new response arrives
- **AND** quoting does not create a generation task or charge the account

#### Scenario: Older gateway
- **WHEN** the gateway quote endpoint returns 404 or 405
- **THEN** the existing supported fixed-price estimate remains available
- **AND** authorization failures, invalid responses and unsupported usage never fall back to a possibly different public price

#### Scenario: Unsupported submission protocol
- **WHEN** the selected image/video route has no shared normalized submission builder or uses an incompatible request schema
- **THEN** the canvas displays an explicit unavailable reason and keeps generation available
- **AND** it does not guess wire dimensions or use a numeric pricing fallback
