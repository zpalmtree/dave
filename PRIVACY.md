# Dave and Sluglicious privacy policy

Last updated: 15 October 2026

## Scope and contact

This policy covers the Dave and Sluglicious Discord applications operated by
`zpalmtree`, including Sluglicious's connected holder-verification service.
Their application IDs are `446154284514541579` and `903156913724874832`.
The chat-bot source is available at <https://github.com/zpalmtree/dave>.
Independent operators of copies of this software are responsible for their own
data practices; this policy does not describe their deployments.

To request deletion from a bot, mention it followed by `privacy`, click
**Request deletion**, and confirm. You can also use `$privacy delete` with the
bot's configured prefix. This saves a request reference and opts you out.
`privacy status` shows whether the request is pending or marked completed.
Requests are reviewed by the operator; submission does not mean deletion has
already finished. No holder role or direct message to the operator is required
to submit a request.

For privacy questions, access, correction, or additional deletion details, contact
`zpalmtree` privately on Discord in a server where the bot operates. A server
administrator can help put you in touch with the operator. Include your Discord
user ID and enough context to identify the relevant feature or records. Do not
post private messages, wallet credentials, or other sensitive information in a
public GitHub issue. General software issues can be reported through the
[repository](https://github.com/zpalmtree/dave/issues).

The separate private meeting assistant NSA has its own
[privacy policy](docs/nsa-privacy.md).

## Data the applications process

Depending on the features used and the channels the bot can access, the
applications process:

- Discord user, server, channel, message and reply IDs; display names; timestamps;
  messages, links, attachments, and reactions needed for the relevant feature.
- Commands and their arguments, replies and conversation context, submitted
  images/audio/video, and generated responses or media.
- Saved quotes, reminders and their text, watch lists, game state and preferences,
  command-use records, and AI token-usage and estimated-cost records.
- Media-generation job records, prompts, source media, generated files, and
  diagnostic logs. Errors may include command or message text.
- For people who use Sluglicious holder verification, the association between a
  Discord user ID and public wallet addresses, relevant public blockchain
  holdings/staking/activity, and Discord roles needed to maintain eligibility.
  This does not require a wallet seed phrase or private key.

Ordinary messages may be processed without a command for link previews,
attachment transcription, and conversation context. A summary requested by one
participant may include other participants' messages in that channel.

## Purposes and sharing

The data supports the requested bot features: answering commands, repairing link
previews, transcribing media, summarizing conversations, generating media,
maintaining reminders and community features, updating holder roles, and
operating and troubleshooting these services.

Responses, summaries, previews and generated media are normally posted back to
Discord and are visible to people with access to the destination channel.
Information included in those outputs may originate in the conversation being
summarized or the material supplied to the bot.

AI features send the necessary prompt, conversation context, or media to the
provider used by that feature. Integrations include OpenAI, Anthropic, Google,
xAI and Groq. Each command uses the providers needed for that feature.
Video processing and AI requests made by the operator may also run on
operator-managed workers. Link-preview and other external-service features
send the relevant URL or request to the corresponding service. Hosting and
storage providers process data as part of operating the application.

The bot software uses AI services for inference, such as generating an answer or
transcript. It does not implement model training or fine-tuning on Discord
messages. Provider-side handling and retention depend on the provider and the
service/account settings; this policy does not promise zero retention by those
providers.

We do not sell Discord data or provide it to advertising networks or data
brokers. Data may also need to be disclosed where required by law.

## Storage and retention

Some data is held in process memory, and some is written to operator-managed
databases, files, media-job storage and logs. Saved feature data and operational
records can persist across bot restarts. Routine command-use logs retain command
names, user/channel/server IDs and timestamps, but no longer store command
arguments. Existing argument values are cleared from the active bot databases
when this update starts. This does not remove copies in older backups or other
feature-specific storage, such as reminders or media-generation jobs.

The operator-managed bot and verification servers now use encrypted storage
for application databases, temporary files, media-job files, application logs
and retained migration backups. Older server database copies and the local
development database copies identified during the migration were also moved
to encrypted storage. The operator-managed Windows media worker uses Windows
Encrypting File System (EFS) for its working files, input/output media,
temporary files, logs and GPU coordinator records. Its migration backup is
stored in the operator's encrypted filesystem. These protections do not
establish encryption of AI-provider systems or historical hosting-provider
snapshots.

The summary cache is capped at 5,000 messages per channel. Summary requests use
a 12-hour history window; that window is not a 12-hour expiry for the cache.
In-memory caches disappear when their process restarts, but the bot may retrieve
accessible message history again for a later request. The application does not
currently have a universal automatic expiry schedule for persistent records.

Deletion-request records contain the requesting user ID, platform, request
reference, status, and submission/completion timestamps. These records support
handling requests and displaying their status. The operator reviews the queue
and marks a request completed only after addressing it.

Data is retained for the features and operation described above. Use the privacy
panel to request deletion, or contact the operator for access, correction, or
help. Requests are handled manually, and data that is no longer needed for these
purposes or is subject to a valid deletion request will be removed, except where
retention is required
by law. The operator may need to verify that a request relates to your data.

Deleting a Discord message does not automatically erase every cached copy,
command log, saved quote, generated output, or provider-side record. Include
relevant message IDs or feature details in a deletion request so these copies
can be identified. Discord and service providers also maintain their own data
under their applicable policies.

## Choices and access

Use the bot's configured prefix followed by `privacy` (for example, `$privacy`)
to open a panel with the policy, status, opt-out/opt-in buttons and a deletion
request button. Button responses in Discord are private to the person clicking,
and always affect that person's own account. `privacy optout` stops new processing
of your messages and commands by that bot, except for privacy controls.
`privacy optin` enables processing again. In Discord, you can also mention the
bot followed by `privacy`, `privacy optout`, or `privacy optin`; this works even
when Message Content access is unavailable and the bot is connected in its
limited mode. These controls are available without a holder role.

Opt-out preferences persist across restarts and apply to the individual bot on
the platform where you set them; set the preference separately with Dave and
Sluglicious if you use both. We store your user ID and platform to enforce the
preference. Opted-out authors' messages are excluded from new summaries and
fetched reply context. Conversation caches are cleared when preferences change.
The bot still receives events and history batches from Discord and checks author
IDs so it can discard excluded messages; opting out cannot prevent Discord from
sending those events.

Opting out does not cancel work already submitted, delete existing persistent
records or published outputs, or control copies of your content posted by other
users. Contact the operator for deletion of existing records or outputs.
Server administrators can restrict the channels the bot can view or remove it
from a server to stop future access there. Not invoking a command alone does
not prevent the ordinary-message features described above.

Avoid sharing confidential material with a bot feature or in a channel whose
content you do not want that feature to process. Hosting credentials and bot
tokens are not part of the public source. This policy does not claim that every
stored copy across those separate systems is encrypted or automatically deleted.

## Changes

Updates will be published at this URL with a revised date. Material changes to
data use should be communicated to affected users before they take effect.
