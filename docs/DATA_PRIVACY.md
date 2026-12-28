# Data and privacy

Local first. Nothing about a person is stored on Stay's server unless they turn on the server copy of history.

| What | Where it lives | Who else sees it |
|---|---|---|
| Profile, sessions, outcomes, check-ins, memory, calibration, voice preferences | This browser (`stay_*` in localStorage) | Nobody |
| Today list, parked thoughts, routines, reminders | This browser | Nobody |
| Your own API keys (optional) | This browser | Sent with each request through Stay's server to the provider you chose, used once, never stored or logged |
| Microphone audio (fast voice) | Streams from the browser straight to AssemblyAI for transcription | AssemblyAI. Stay saves no audio |
| What you said, as text | Through Stay's server to the language model that writes the reply (Groq by default, or your provider). Safety gates run first | The model provider |
| The reply, as text | To AssemblyAI to be spoken | AssemblyAI |
| Microphone audio (standard voice) | AssemblyAI Voice Agent does transcription, reply and speech | AssemblyAI |
| Up to three keywords for the orb | Shape service (a small model) | The model provider; never sentences, never crisis or medication wording |
| Clinician report | Built in the browser as a PDF | Only whoever you give the file to |
| Cloud sync (optional, off by default) | Supabase with row-level security | Only you |
| Server copy of history (optional, off by default, needs a database) | PostgreSQL next to the server: task, first step, barrier, approach, times, outcome, rating. No audio, care context, check-ins or memory | Whoever runs the server |
| Feedback (only when sent) | Same database: yes or no, the sentence, the day. No link to a person | Whoever runs the server |
| Request logs | Vercel (address, time, route) | Not the content of what you said |

Controls: Settings has "Download all my data" (JSON) and "Delete all my data" (every `stay_*` key including your keys the server copy of history and, when signed in, the cloud rows). The menu shows what Stay remembers and lets you remove any of it.

Not claimed: end-to-end encryption, a retention policy for AssemblyAI or Groq (read theirs; links are in the privacy page), or HIPAA/GDPR certification. Voice about mental-health-adjacent topics can count as sensitive data under UK GDPR; the design choice is to keep as little as possible and none of it on Stay's server without a clear yes.

## The server copy

- **Consent.** A tick box and a button. The server creates nothing until it gets the yes, with the version of the text.
- **Identity.** No accounts. The browser gets a random 256-bit key in an HttpOnly, Secure, SameSite=Strict cookie. The database keeps only its SHA-256 hash. Each query is limited to the owner of the key.
- **Delete.** Settings deletes the copy, or "Delete all my data" does. The owner row and its entries are removed with SQL `delete`. A test reads the database after it.
- **Retention.** 90 days with no visit; feedback 365 days. The purge runs when the server gets traffic.
- **Logs.** The server logs only an error code. PostgreSQL runs with terse errors and no statement text.

## What is not protected

- Whoever runs the server or has database access can read the entries. Stay does not encrypt each field.
- Deleted rows stay on disk until PostgreSQL vacuums, and in database backups for up to 7 days (AWS plan).
- Anyone who can use this browser can read and delete the copy. A script injected into the page could too, while the page is open, but it cannot steal the key.
- The rate limits are in memory, per server. A caller with many addresses can create many empty owners.
- If the cookie is lost, the person cannot reach the copy. It goes when the 90 days end.
- Feedback cannot be found and removed for one person, because it has no link to them.
- No legal review. No data protection impact assessment. Do not treat this as ready for real health records.
