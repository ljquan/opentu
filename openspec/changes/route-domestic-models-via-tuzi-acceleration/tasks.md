## 1. Routing policy
- [x] 1.1 Add the centralized domestic model classifier and focused unit tests.
- [x] 1.2 Override only Tuzi-compatible invocation contexts to use the accelerated endpoint for domestic models.

## 2. Endpoint failover
- [x] 2.1 Add `apihk.tu-zi.com` to the trusted Tuzi endpoint registry and preserve endpoint discovery compatibility.
- [x] 2.2 Expand safe fallback ordering without replaying ambiguous mutating submissions.
- [x] 2.3 Cover explicit retryable responses, read-only network failures, and ambiguous POST behavior with transport tests.

## 3. Verification
- [x] 3.1 Run focused provider-routing and transport tests.
- [x] 3.2 Run Drawnix type checking and the applicable build/test checks.
- [x] 3.3 Validate the OpenSpec change strictly and update every task checkbox after implementation.
