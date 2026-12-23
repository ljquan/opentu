## ADDED Requirements

### Requirement: Muse Video 2.0 model contract

The application MUST expose `muse-video-2.0` as a video model with a default duration of 10 seconds, an allowed duration range of 4–30 integer seconds, a fixed 720p output resolution, and the ratios `16:9`, `9:16`, `4:3`, `3:4`, `1:1`, and `21:9`.

#### Scenario: Model parameters are shown

- **WHEN** a user selects `muse-video-2.0`
- **THEN** the model selector and parameter panel show the documented duration, resolution and ratio options

#### Scenario: Invalid duration is rejected

- **WHEN** a Muse 2.0 request contains a non-integer duration outside 4–30 seconds
- **THEN** the request is rejected before network submission

### Requirement: Muse Video 2.0 reference inputs

The application MUST serialize Muse 2.0 reference media as JSON arrays of typed objects and MUST support up to 20 reference images, 5 reference videos, and 5 reference audios. A continuation request MUST serialize a completed Muse 2.0 task as `previous_video`.

#### Scenario: Typed references are serialized

- **WHEN** the user supplies image, video or audio references through the video input workflow
- **THEN** the request contains the corresponding `reference_images`, `reference_videos` or `reference_audios` arrays

#### Scenario: Continuation uses a prior task

- **WHEN** the user provides a valid completed Muse 2.0 task ID for continuation
- **THEN** the request contains `previous_video.video_id` and does not convert it into a generic media URL

#### Scenario: Reference limits are enforced

- **WHEN** any reference category exceeds its documented limit or a task ID is malformed
- **THEN** the request is rejected before network submission

### Requirement: Muse Video 2.0 asynchronous lifecycle

The application MUST submit Muse 2.0 through the provider binding for `/videos`, poll the returned task until completion or failure, and resolve the completed media through the provider's content or result URL without creating a second task.

#### Scenario: Successful generation is restored

- **WHEN** a Muse 2.0 task reaches a completed state
- **THEN** the resulting video URL is inserted into the existing generation result flow and can be restored after a page reload

#### Scenario: Submission timeout is recoverable

- **WHEN** submission succeeds but polling is interrupted
- **THEN** the existing task ID is retained for resume polling and the client does not automatically repeat the submission
