## ADDED Requirements

### Requirement: HappyWan Exact Model Contracts
The system SHALL recognize happywan and happywan-prime as Qwen video models and submit their supported parameters through the existing asynchronous video endpoint without inheriting the Wan 3.0 or HappyHorse request contract.

#### Scenario: Fixed or intelligent duration
- **WHEN** a user selects a HappyWan model
- **THEN** the controls SHALL expose 2–45 seconds, intelligent duration, 480P/720P/1080P and the documented ratios
- **AND** the default SHALL explicitly send 5 seconds and 1080P with adaptive ratio rather than omitting duration

#### Scenario: Unsupported old Wan fields
- **WHEN** a programmatic caller explicitly supplies seed, prompt_extend, file or link
- **THEN** submission SHALL fail locally without creating a remote task

### Requirement: HappyWan Composer Media
The system SHALL use current composer attachments directly, preserving per-type order, without requiring duplicate advanced media entry.

#### Scenario: Automatic or explicit reference generation
- **WHEN** the composer submits images in automatic mode
- **THEN** one or two images SHALL become first frame or first and last frame
- **AND** more images or video/audio inputs SHALL become mixed references
- **AND** explicit reference mode SHALL treat even one or two images as reference images

#### Scenario: Valid native frame and media inputs
- **WHEN** a caller provides a standalone last frame or documented reference inputs
- **THEN** the client SHALL permit the last frame without requiring a first frame
- **AND** frames SHALL NOT be combined with mixed references
- **AND** the client SHALL validate documented media types, counts and locally available limits before submission

### Requirement: HappyWan Edit Extend And Results
The system SHALL preserve explicit generation actions and reject invalid combinations, retaining asynchronous task identity and output metadata.

#### Scenario: Edit and extend restrictions
- **WHEN** edit or extend is selected
- **THEN** a reference video and adaptive ratio SHALL be required
- **AND** edit SHALL require intelligent duration
- **AND** extend SHALL reject image and audio references

#### Scenario: Successful output and failure recovery
- **WHEN** a task completes with mp4 or mov and optionally a last-frame URL
- **THEN** the existing result flow SHALL retain the video and optional last-frame metadata
- **AND** errors or polling interruptions SHALL NOT cause another generation POST
