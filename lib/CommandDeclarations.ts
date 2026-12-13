import { handlePrivacy } from './PrivacyCommand.js';
import {
    Message,
    EmbedBuilder,
} from 'discord.js';

import {
    Args,
    Command,
} from './Types.js';

import {
    Paginate,
    DisplayType,
} from './Paginate.js';

import {
    canAccessCommand,
    slugUserGate,
} from './Utilities.js';

import {
    handleDefine,
} from './Define.js'

import {
    handleFortune,
    handleMath,
    handleRoll,
    handleQuote,
    handleQuotes,
    handleSuggest,
    handleKitty,
    handleDoggo,
    handleDot,
    handleImgur,
    handleTime,
    handleDate,
    handleStock,
    handleCountdown,
    handlePurge,
    handleQuery,
    handleExchange,
    handleAvatar,
    handleImage,
    handleYoutube,
    handleReady,
    handlePoll,
    handleMultiPoll,
    handlePrice,
    handleGroundhog,
    handleGroove,
    handleKek,
    handleNut,
    handleMoney,
    handleViper,
    handleItsOver,
    handleChickenFried,
    handleGooning,
    handleNaggers,
} from './CommandImplementations.js';

import {
    handleChatGPT,
    handleDrunk,
    handleTranscribe,
    handleBuggles,
    handleTranslate,
    handleCImage,
    handleRemoveBg,
} from './OpenAI.js';

import {
    handleGemini,
    handleGeminiImageGen,
    handleGeminiCaption,
} from './Gemini.js';
import {
    handleClaude,
} from './Claude.js';

import {
    handleGrok,
    handleGrokImage,
} from './Grok.js';

import {
    handleTimers,
    handleTimer,
    deleteTimer,
} from './Timer.js';

import {
    handleSummarize,
} from './Summarize.js';

import { exchangeService } from './Exchange.js';

import { handleWeather } from './Weather.js';

import { handleWorldCup } from './WorldCup.js';

import {
    handleCommandsTokens,
    handleGlobalTokens,
    handleStats,
    handleTokens,
    handleUsersStats,
    handleUsersTokens,
} from './StatsCommands.js';

import { config } from './Config.js';

import {
    castVideoHandler,
    characterVideoHandler,
    discordOnlyGate,
    handleMinimaxFastVideo,
    handleMinimaxVideo,
    handleVideoAdmin,
    handleVideoQueue,
    handleVideoStats,
    ownerOnlyVideoGate,
    singleVideoResponderGate,
} from './VideoGeneration.js';

import { VIDEO_CHARACTERS, VideoCharacter, videoCharacterCast } from './VideoCharacters.js';

import { videoGalleryHandler } from './VideoGallery.js';

import {
    handleQwenEdit,
    handleQwenImage,
} from './QwenImage.js';

/* The commands that star each character: his own, or his cast's shared one. */
const CHARACTER_COMMANDS = [...new Set(VIDEO_CHARACTERS.map(character => character.cast
    || character.commands.minimax?.variant).filter((command): command is string => Boolean(command)))];

/* Each built-in video character gets a command, plus a faster one where he offers it. A cast's
 * members share one command instead. */
function characterVideoCommands(character: VideoCharacter): Command[] {
    if (character.cast) {
        return videoCharacterCast(character.cast)[0] === character ? [castVideoCommand(character.cast, character)] : [];
    }
    const { minimax, minimaxfast } = character.commands;
    const costars = CHARACTER_COMMANDS.filter(command => command !== minimax?.variant);
    const commands: Command[] = [];
    if (minimax) {
        commands.push({
            aliases: [minimax.variant, ...(minimax.aliases || [])],
            discordOnly: true,
            primaryCommand: {
                argsFormat: Args.Combined,
                implementation: characterVideoHandler(character, 'minimax'),
                description: `Make a video starring ${character.name}. Use up to 3 reference images or a clip. Use “replace” to edit someone in a video or GIF.`,
                examples: [{ value: `${minimax.variant} ${character.example}` },
                    { value: `${minimax.variant} --image-provider grok shows the logo from image 1 on the phone in image 2` },
                    { value: `${minimax.variant} replace the dancer with ${character.name}, keeping the same moves` }],
            },
            relatedCommands: [...(minimaxfast ? [minimaxfast.variant] : []), ...costars, 'minimax', 'minimaxfast', 'videoqueue'],
            commandGates: [discordOnlyGate, singleVideoResponderGate],
        });
    }
    if (minimaxfast) {
        commands.push({
            aliases: [minimaxfast.variant, ...(minimaxfast.aliases || [])],
            discordOnly: true,
            primaryCommand: {
                argsFormat: Args.Combined,
                implementation: characterVideoHandler(character, 'minimaxfast'),
                description: `Make a faster ${character.name} video from your idea, up to 3 reference images, or a frame from a clip.`,
                examples: [{ value: `${minimaxfast.variant} ${character.example}` },
                    { value: `${minimaxfast.variant} --image-provider grok shows the logo from image 1 on the phone in image 2` }],
            },
            relatedCommands: [...(minimax ? [minimax.variant] : []), 'minimaxfast', 'videoqueue'],
            commandGates: [discordOnlyGate, singleVideoResponderGate],
        });
    }
    return commands;
}

function castVideoCommand(cast: string, first: VideoCharacter): Command {
    const pinned = Number(first.id.replace(/\D/g, ''));
    return {
        aliases: [cast],
        discordOnly: true,
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: castVideoHandler(cast),
            description: `Make a video starring a random ${first.name} from the cast, or pick one with #number. Use up to 3 reference images or a clip. Use “replace” to edit someone in a video or GIF.`,
            examples: [{ value: `${cast} ${first.example}` },
                { value: `${cast} #${pinned} ${first.example}` },
                { value: `${cast} replace the dancer with the ${first.noun || first.name}, keeping the same moves` }],
        },
        relatedCommands: [...CHARACTER_COMMANDS.filter(command => command !== cast), 'minimax', 'videoqueue'],
        commandGates: [discordOnlyGate, singleVideoResponderGate],
    };
}

/* Keep shared command order synchronized across deployment tracks. */
const sharedCommands: Command[] = [
    {
        aliases: ['privacy'],
        primaryCommand: {
            argsFormat: Args.Combined,
            needDb: true,
            implementation: handlePrivacy,
            description: 'Open privacy controls, opt out, or request data deletion with privacy delete.',
            examples: [{ value: 'privacy' }, { value: 'privacy optout' }, { value: 'privacy optin' }],
        },
    },
    {
        aliases: ['minimax'],
        discordOnly: true,
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleMinimaxVideo,
            description: 'Make a video with up to 3 attached or replied-to images. Use “replace” to edit a video or GIF. Other clips supply a starting frame.',
            examples: [{ value: 'minimax an arcade kart race between historical figures' },
                { value: 'minimax put the dog from image 1 in the car from image 2 on the street in image 3' },
                { value: 'minimax replace the red car with the blue car in the attached image' }],
        },
        relatedCommands: ['minimaxfast', 'oalgo', 'slug', 'videoqueue'],
        commandGates: [discordOnlyGate, singleVideoResponderGate],
    },
    ...VIDEO_CHARACTERS.flatMap(characterVideoCommands),
    {
        aliases: ['minimaxfast'],
        discordOnly: true,
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleMinimaxFastVideo,
            description: 'Make a faster video from your idea, up to 3 reference images, or a frame from a clip.',
            examples: [{ value: 'minimaxfast an arcade kart race between historical figures' }],
        },
        relatedCommands: ['minimax', 'oalgo', 'videoqueue'],
        commandGates: [discordOnlyGate, singleVideoResponderGate],
    },
    {
        aliases: ['qwenimage'],
        discordOnly: true,
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleQwenImage,
            description: 'Generate or edit an image with local Qwen Image 2.1. Use optional --aspect 16:9 and up to 3 attached or replied-to images',
            examples: [
                { value: 'qwenimage a lighthouse keeper feeding seagulls at dawn' },
                { value: 'qwenimage --aspect 9:16 a neon ramen stall in the rain' },
            ],
        },
        relatedCommands: ['qwenedit', 'grokimage', 'cimage'],
        commandGates: [discordOnlyGate, singleVideoResponderGate],
    },
    {
        aliases: ['qwenedit'],
        discordOnly: true,
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleQwenEdit,
            description: 'Edit or combine up to 3 attached or replied-to images with local Qwen-Image-Edit-2511. Use --fast for 4 steps',
            examples: [
                { value: 'qwenedit put him on a pirate ship' },
                { value: 'qwenedit --fast give him a fez' },
            ],
        },
        relatedCommands: ['qwenimage', 'grokimage', 'cimage'],
        commandGates: [discordOnlyGate, singleVideoResponderGate],
    },
    {
        aliases: ['videoqueue', 'vq'],
        discordOnly: true,
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleVideoQueue,
            description: 'Show this server\'s video queue or cancel one of your jobs',
            examples: [
                { value: 'videoqueue' },
                { value: 'videoqueue cancel 12ab34cd' },
            ],
        },
        relatedCommands: ['minimax', 'minimaxfast', 'oalgo'],
        commandGates: [discordOnlyGate, singleVideoResponderGate],
    },
    {
        aliases: ['oalgos', 'oalgohistory', 'oalgogallery'],
        discordOnly: true,
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: videoGalleryHandler(),
            description: 'Browse this server\'s past Oalgo videos in random order, with a download link for each. Add “mine”, a mention, or words to search the prompts.',
            examples: [
                { value: 'oalgos' },
                { value: 'oalgos mine' },
                { value: 'oalgos tacos' },
            ],
        },
        relatedCommands: ['oalgo', 'videoqueue'],
        commandGates: [discordOnlyGate, singleVideoResponderGate],
    },
    {
        aliases: ['videogen'],
        hidden: true,
        discordOnly: true,
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleVideoAdmin,
            description: 'Control the local video worker',
            examples: [
                { value: 'videogen status' },
                { value: 'videogen pause' },
                { value: 'videogen pause 90m' },
                { value: 'videogen resume' },
            ],
        },
        commandGates: [discordOnlyGate, singleVideoResponderGate, ownerOnlyVideoGate],
    },
    {
        aliases: ['videostats'],
        hidden: true,
        discordOnly: true,
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleVideoStats,
            description: 'Show structured local video pipeline and GPU performance metrics',
            examples: [
                { value: 'videostats' },
                { value: 'videostats minimaxfast' },
            ],
        },
        relatedCommands: ['videogen'],
        commandGates: [discordOnlyGate, singleVideoResponderGate, ownerOnlyVideoGate],
    },
    {
        aliases: ['roll', 'reroll'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleRoll,
            description: 'Gets your post number and its repeating digits',
            examples: [
                {
                    name: 'Example',
                    value: 'roll',
                },
                {
                    name: 'Example',
                    value: 'roll d20',
                },
                {
                    name: 'Example',
                    value: 'roll 6d10',
                },
            ],
        }
    },
    {
        aliases: ['quote'],
        primaryCommand: {
            argsFormat: Args.DontNeed,
            implementation: handleQuote,
            description: 'Gets a random quote',
            needDb: true,
        },
        relatedCommands: [
            'addquote',
            'quotes',
        ],
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['addquote', 'suggest', 'suggestquote'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleSuggest,
            description: 'Suggest a new quote',
            needDb: true,
            examples: [
                {
                    value: 'suggest "im a prancing lala boy" - you',
                },
            ],
        },
        relatedCommands: [
            'quote',
            'quotes',
        ],
    },
    {
        aliases: ['quotes'],
        primaryCommand: {
            argsFormat: Args.DontNeed,
            implementation: handleQuotes,
            description: 'View all quotes',
            needDb: true,
        },
        relatedCommands: [
            'addquote',
            'quote',
        ],
    },
    {
        aliases: ['fortune'],
        primaryCommand: {
            argsFormat: Args.DontNeed,
            implementation: handleFortune,
            description: 'Get your fortune',
            examples: [
                {
                    value: 'fortune',
                },
                {
                    value: 'fortune I die tomorrow',
                },
            ],
        },
    },
    {
        aliases: ['math'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleMath,
            description: 'Perform math or conversions',
            helpDescription: 'Perform computations using the [math.js](https://mathjs.org/docs/index.html) library',
            examples: [
                {
                    value: 'math 123 * 456',
                },
                {
                    value: 'math 100 fahrenheit to celsius',
                }
            ],
        },
    },
    {
        aliases: ['groundhog', 'woodchuck', 'hog'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleGroundhog,
            description: 'Make the groundhog say something',
            examples: [
                {
                    value: 'groundhog Slorg',
                },
                {
                    value: 'groundhog @Slorg',
                },
            ],
        },
    },
    {
        aliases: ['dance', 'groove'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleGroove,
            description: 'Dance for me',
            examples: [
                {
                    value: 'groove Slorg',
                },
            ],
        },
    },
    {
        aliases: ['kek', 'lmao'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleKek,
            description: 'Kek slug say thing',
            examples: [
                {
                    value: 'kek Slorg',
                },
            ],
        },
    },
    {
        aliases: ['nut', 'nutnut'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleNut,
            description: 'Nut slug say thing',
            examples: [
                {
                    value: 'nut Slorg',
                },
            ],
        },
    },
    {
        aliases: ['money', 'cash'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleMoney,
            description: 'money man say thing',
            examples: [
                {
                    value: 'money Slorg',
                },
            ],
        },
    },
    {
        aliases: ['viper'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleViper,
            description: 'viper say thing',
            examples: [
                {
                    value: 'viper Slorg',
                },
            ],
        },
    },
    {
        aliases: ['doggo', 'dog', 'doggy'],
        primaryCommand: {
            argsFormat: Args.Split,
            implementation: handleDoggo,
            description: 'Get a random dog picture',
            examples: [
                {
                    value: 'doggo',
                },
                {
                    value: 'doggo corgi',
                },
                {
                    value: 'doggo golden retriever',
                },
            ],
        },
        relatedCommands: [
            'kitty',
        ],
    },
    {
        aliases: ['kitty', 'cat'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleKitty,
            description: 'Get a random cat picture',
            examples: [
                {
                    value: 'kitty',
                },
                {
                    value: 'kitty persian',
                },
                {
                    value: 'kitty european burmese',
                },
            ],
        },
        relatedCommands: [
            'doggo',
        ],
    },
    {
        aliases: ['price'],
        primaryCommand: {
            argsFormat: Args.DontNeed,
            implementation: handlePrice,
            description: "Displays cryptocurrency prices",
        },
    },
    {
        aliases: ['worldcup', 'wc'],
        primaryCommand: {
            argsFormat: Args.DontNeed,
            implementation: handleWorldCup,
            description: 'Show upcoming World Cup matches',
            examples: [
                {
                    value: 'worldcup',
                },
                {
                    value: 'wc',
                },
            ],
        },
    },
    {
        aliases: ['help'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleHelp,
            description: 'Displays this help',
        },
    },
    {
        aliases: ['dot'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleDot,
            description: 'Get the Global Consciousness Project Dot Graph',
            helpDescription: 'The Global Consciousness Project collects random numbers from ' +
                'around the world. These numbers are available on the GCP website. ' +
                'This website downloads those numbers once a minute and performs ' +
                'sophisticated analysis on these random numbers to see how coherent ' +
                'they are. That is, we compute how random the random numbers coming ' +
                'from the eggs really are. The theory is that the Global Consciousness ' +
                'of all Beings of the Planet affect these random numbers... Maybe ' +
                'they aren\'t quite as random as we thought.\n\nThe probability time ' +
                'window is one and two hours; with the display showing the more ' +
                'coherent of the two. For more information on the algorithm you can ' +
                'read about it on the GCP Basic Science page ' +
                '(<http://global-mind.org/science2.html#hypothesis>)',
        },
    },
    {
        aliases: ['pizza'],
        primaryCommand: {
            argsFormat: Args.DontNeed,
            implementation: handleImgur.bind(undefined, 'r/pizza'),
            description: 'Get a random r/pizza picture',
        },
    },
    {
        aliases: ['time'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleTime,
            description: 'Get the current time in your Discord locale',
            examples: [
                {
                    value: 'time',
                },
            ],
        },
        relatedCommands: [
            'date',
        ],
    },
    {
        aliases: ['date'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleDate,
            description: 'Get the current date in your Discord locale',
            examples: [
                {
                    value: 'date',
                },
            ],
        },
        relatedCommands: [
            'time',
        ],
    },
    {
        aliases: ['timer', 'reminder'],
        primaryCommand: {
            argsFormat: Args.Split,
            implementation: handleTimer,
            description: 'Set a timer to remind you of something',
            helpDescription: 'Set a timer using a duration or a future date, followed by an optional description. Time units: `y` (year), `M` (month; legacy `mm` also works), `w` (week), `d` (day), `h` (hour), `m` (minute), `s` (second). Dates: `YYYY-MM-DD`, optionally followed by `HH:mm` or `HH:mm:ss` (a space or `T` separates date and time). Dates without a time use midnight UTC; times without a timezone use UTC. Append `Z` or a numeric offset such as `-05:00` to the time to specify its timezone.',
            needDb: true,
            examples: [
                {
                    name: 'Set a timer with a description',
                    value: 'timer 5m coffee',
                },
                {
                    name: 'Set a timer',
                    value: 'timer 2h5m',
                },
                {
                    name: 'Set a super long timer',
                    value: 'timer 1y2M3w4d5h6m7s',
                },
                {
                    name: 'Remind me on a specific date (midnight UTC)',
                    value: 'reminder 2030-12-25 Christmas',
                },
                {
                    name: 'Remind me at a specific date and time with a timezone',
                    value: 'timer 2030-12-25 09:00-05:00 open presents',
                },
            ],
        },
        subCommands: [
            {
                argsFormat: Args.DontNeed,
                implementation: handleTimers,
                description: 'View running timers',
                aliases: ['list'],
                needDb: true,
                examples: [
                    {
                        name: 'View running timers',
                        value: 'timer list',
                    },
                ],
            },
            {
                argsFormat: Args.Split,
                implementation: deleteTimer,
                description: 'Delete a timer by ID',
                aliases: ['delete'],
                needDb: true,
                examples: [
                    {
                        name: 'Delete a timer by ID',
                        value: 'timer delete 1',
                    },
                ],
            },
        ],
        relatedCommands: [
            'timers',
        ],
    },
    {
        aliases: ['countdown'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleCountdown.bind(undefined, "Let's jam!"),
            description: 'Perform a countdown',
            examples: [
                {
                    value: 'countdown',
                },
                {
                    value: 'countdown 5',
                },
            ],
        },
        relatedCommands: [
            'ready',
            'pause',
        ],
    },
    {
        aliases: ['purge'],
        discordOnly: true,
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handlePurge,
            description: 'Delete all your messages across accessible channels and threads in this server. Use purge status to check progress.',
            examples: [{ value: 'purge' }, { value: 'purge status' }],
        },
    },
    {
        aliases: ['translate'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleTranslate,
            description: 'Translate text from a message or multiple images',
            examples: [
                {
                    name: 'Translate to english',
                    value: 'translate C\'est la vie',
                },
                {
                    name: 'Translate to another language',
                    value: 'translate to french: Such is life',
                }
            ],
        },
    },
    {
        aliases: ['pause'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleCountdown.bind(undefined, 'pause'),
            description: 'Perform a pause',
            examples: [
                {
                    value: 'pause',
                },
                {
                    value: 'pause 5',
                },
            ],
        },
        relatedCommands: [
            'countdown',
            'ready',
        ],
    },
    {
        aliases: ['query', 'search'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleQuery,
            description: 'Search the web with Google Custom Search',
            examples: [
                {
                    name: 'Search the web',
                    value: 'query apple',
                },
                {
                    name: 'Find a Wikipedia result',
                    value: 'query Arnold Schwarzenegger wikipedia',
                },
                {
                    name: 'Search for a topic',
                    value: 'query Valley Forge National Historical Park',
                },
                {
                    name: 'Search for a category',
                    value: 'query Simpsons Characters',
                },
            ],
        },
        relatedCommands: [
            'image',
            'youtube',
        ],
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['exchange'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleExchange,
            description: 'Convert between REAL currencies',
            helpDescriptionFunc: () => `Convert between currencies. Known currencies: \`${exchangeService.getCurrencies().join(',')}\``,
            examples: [
                {
                    value: 'exchange 100 USD to GBP',
                },
                {
                    value: 'exchange 666.66 MXN to EUR',
                },
            ],
        },
    },
    {
        aliases: ['avatar', 'av', 'pfp'],
        primaryCommand: {
            argsFormat: Args.DontNeed,
            implementation: handleAvatar,
            description: 'Retrieve a users avatar',
            examples: [
                {
                    name: `Retrieve bob's avatar`,
                    value: 'avatar @bob',
                },
                {
                    name: 'Retrieve your own avatar',
                    value: 'avatar',
                },
            ],
        },
    },
    {
        aliases: ['image', 'img'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleImage,
            description: 'Search images with Google Custom Search',
            examples: [
                {
                    value: 'image sunset',
                },
            ],
        },
        relatedCommands: [
            'query',
            'youtube',
        ],
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['youtube', 'video', 'yt'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleYoutube,
            description: 'Query youtube',
            examples: [
                {
                    value: 'youtube install gentoo',
                },
            ],
        },
        relatedCommands: [
            'query',
            'image',
        ],
    },
    {
        aliases: ['poll', 'vote'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handlePoll,
            description: 'Propose a yes/no query and let users vote',
            examples: [
                {
                    value: 'poll Do you like peanut butter?',
                },
            ],
        },
        relatedCommands: [
            'multipoll',
        ],
    },
    {
        aliases: ['multipoll', 'multivote'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleMultiPoll,
            description: 'Create a query with multiple options and let users vote',
            helpDescription: 'Create a query with multiple options and let users vote. ' +
                'Multipoll should start with the query, then be followed by a forward slash (`/`). ' +
                'Then, enter the poll options, each one again separated by a forward slash.',
            examples: [
                {
                    value: 'multipoll What is your favourite fast food restaurant? / McDonalds / Burger King / Wendys / Taco Bell',
                },
            ],
        },
        relatedCommands: [
            'poll',
        ],
    },
    {
        aliases: ['stats'],
        primaryCommand: {
            argsFormat: Args.Split,
            implementation: handleStats,
            description: 'View bot usage statistics',
            needDb: true,
            examples: [
                {
                    name: `View most used commands`,
                    value: 'stats',
                },
                {
                    name: `View number of times users have used a specific command`,
                    value: 'stats fortune',
                },
                {
                    name: 'View most used commands for a user',
                    value: 'stats @bob',
                },
            ],
        },
        subCommands: [
            {
                argsFormat: Args.DontNeed,
                implementation: handleUsersStats,
                description: 'View number of times users have used the bot',
                aliases: ['users', 'user'],
                needDb: true,
                examples: [
                    {
                        name: `View number of times users have used the bot`,
                        value: 'stats users',
                    },
                ],
            },
        ],
        relatedCommands: [
            'tokens',
        ],
    },
    {
        aliases: ['tokens', 'tokenspend', 'spend'],
        primaryCommand: {
            argsFormat: Args.Split,
            implementation: handleTokens,
            description: 'View AI token spend statistics',
            helpDescription: 'View the estimated token spend of AI commands, ' +
                'broken down by command or by user. Costs are estimates based ' +
                'on provider pricing and may not exactly match your bill.',
            needDb: true,
            examples: [
                {
                    name: `View token spend by user`,
                    value: 'tokens',
                },
                {
                    name: `View who spent the most on a specific command`,
                    value: 'tokens claude',
                },
                {
                    name: 'View token spend of a user, by command',
                    value: 'tokens @bob',
                },
            ],
        },
        subCommands: [
            {
                argsFormat: Args.DontNeed,
                implementation: handleUsersTokens,
                description: 'View AI token spend by user',
                aliases: ['users', 'user'],
                needDb: true,
                examples: [
                    {
                        name: `View token spend by user`,
                        value: 'tokens users',
                    },
                ],
            },
            {
                argsFormat: Args.DontNeed,
                implementation: handleCommandsTokens,
                description: 'View AI token spend by command',
                aliases: ['commands', 'command'],
                needDb: true,
                examples: [
                    {
                        name: `View token spend by command`,
                        value: 'tokens commands',
                    },
                ],
            },
            {
                argsFormat: Args.Split,
                implementation: handleGlobalTokens,
                description: 'View global AI token spend by user, across all servers (bot admin only)',
                aliases: ['global'],
                needDb: true,
                examples: [
                    {
                        name: `View global token spend by user`,
                        value: 'tokens global',
                    },
                    {
                        name: `View a user's global token spend, by command`,
                        value: 'tokens global @bob',
                    },
                ],
            },
        ],
        relatedCommands: [
            'stats',
        ],
    },
    {
        aliases: ['timers'],
        primaryCommand: {
            argsFormat: Args.DontNeed,
            implementation: handleTimers,
            description: 'View the status of running timers',
            needDb: true,
        },
        relatedCommands: [
            'timer',
        ],
    },
    {
        aliases: ['ready'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleReady,
            description: 'Verify if users are ready to launch a countdown',
            helpDescription: 'Lets you verify if users are ready for a movie, or other ' +
                'event, and launches a countdown to start the event once all users are ready.' +
                ' The ready event will expire after 5 minutes if all users do not ready up.',
            needDb: true,
            examples: [
                {
                    name: 'Check if everyone is ready for a movie',
                    value: 'ready 1',
                },
                {
                    name: 'Check if specific users are ready',
                    value: 'ready @james @bob',
                },
                {
                    name: 'Check if movie users and specific users are ready',
                    value: 'ready 1 @james @bob',
                },
            ],
        },
        relatedCommands: [
            'countdown',
            'pause',
        ],
    },
    {
        aliases: ['weather', 'forecast'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleWeather,
            description: 'Get the current weather anywhere',
            helpDescription: 'Get the current weather for a place. Type it however ' +
                'you like: a city, neighbourhood, postcode, ZIP code, landmark, nickname ' +
                'or coordinates. Typos and slang are understood.',
            examples: [
                {
                    name: 'Get the weather in a city',
                    value: 'weather paris',
                },
                {
                    name: 'Pick between places with the same name',
                    value: 'weather paris texas',
                },
                {
                    name: 'Get the weather in a ZIP code or post code',
                    value: 'weather 10001',
                },
                {
                    name: 'Use a nickname or landmark',
                    value: 'weather brum',
                },
                {
                    name: 'Use coordinates',
                    value: 'weather 51.5, -0.12',
                },
            ],
        },
    },
    {
        aliases: ['over', 'itsover'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleItsOver,
            description: 'Post it\'s over meme',
        },
    },
    {
        aliases: ['define', 'definition'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleDefine,
            description: 'Get a definition for a word',
            examples: [
                {
                    name: 'define the word \"based\"',
                    value: 'define based',
                },
            ],
        },
    },
    {
        aliases: ['chatgpt', 'chatgtp'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleChatGPT,
            description: 'Ask ChatGPT a question or compare multiple images',
        },
        relatedCommands: [
            'drunk',
        ],
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['drunk', 'homelander', 'homestead', 'homesteader'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleDrunk,
            description: 'Ask a drunk person something',
        },
        relatedCommands: [
            'chatgpt',
        ],
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['chickenfried', 'fried', 'friday', 'fridaynight', 'coldbeer', 'radio', 'sunrise', 'womanseyes', 'preciouschild', 'motherslove', 'jeans', 'repost'],
        primaryCommand: {
            argsFormat: Args.DontNeed,
            implementation: handleChickenFried,
            description: 'Get the chicken fried vid',
        },
    },
    {
        aliases: ['gooning'],
        primaryCommand: {
            argsFormat: Args.DontNeed,
            implementation: handleGooning,
            description: 'Get the gooning vid',
        },
    },
    {
        aliases: ['naggers', 'niggers'],
        primaryCommand: {
            argsFormat: Args.DontNeed,
            implementation: handleNaggers,
            description: 'Post the naggers image',
        },
    },
    {
        aliases: ['summary'],
        primaryCommand: {
            argsFormat: Args.DontNeed,
            implementation: handleSummarize,
            description: 'Get a summary of recent conversation in this channel',
        },
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['transcribe'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleTranscribe,
            description: 'Transcribe audio from an audio or video file or URL',
        },
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['claude'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleClaude,
            description: 'Ask Claude a question or compare multiple images',
        },
        relatedCommands: [
            'drunk',
        ],
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['grok'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleGrok,
            description: 'Ask Grok a question or compare multiple images',
        },
        relatedCommands: [
            'chatgpt',
            'claude',
            'grokimage',
        ],
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['grokimage'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleGrokImage,
            description: 'Generate or edit with Grok using up to 3 attached or replied-to images',
        },
        relatedCommands: [
            'grok',
            'cimage',
            'gimage',
        ],
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['gemini'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleGemini,
            description: 'Ask Gemini a question or compare multiple images',
        },
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['gimage'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleGeminiImageGen,
            description: 'Generate or edit with Gemini using one or more reference images',
        },
        relatedCommands: [
            'cimage',
        ],
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['cimage'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleCImage,
            description: 'Generate or edit with GPT Image using one or more reference images',
        },
        relatedCommands: [
            'gimage',
            'removebg',
        ],
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['removebg'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleRemoveBg,
            description: 'Make a transparent cutout from one or more reference images with GPT Image',
            examples: [
                {
                    value: 'removebg',
                },
                {
                    value: 'removebg clean edges',
                },
            ],
        },
        relatedCommands: [
            'cimage',
            'gimage',
        ],
        commandGates: [
            slugUserGate,
        ],
    },
    {
        aliases: ['caption'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleGeminiCaption,
            description: 'Add a caption to one image or combine several images under one caption with Gemini',
        },
        commandGates: [
            slugUserGate,
        ],
    },
];

/* Commands registered only on this deployment track. The slugs track also
 * registers slugCommands from SlugCommands.ts here. */
const trackCommands: Command[] = [
    {
        aliases: ['stock', 'stonk'],
        primaryCommand: {
            argsFormat: Args.Split,
            implementation: handleStock,
            description: 'Check a stock price',
            examples: [
                {
                    name: 'Check Stock Price',
                    value: 'stock IBM'
                }
            ],
            needDb: false,
        }
    },
    {
        aliases: ['buggles'],
        primaryCommand: {
            argsFormat: Args.Combined,
            implementation: handleBuggles,
            description: 'Generate autism quote',
        },
        relatedCommands: [
            'chatgpt',
            'drunk',
        ],
        commandGates: [
            slugUserGate,
        ],
    },
];

export const Commands: Command[] = [
    ...sharedCommands,
    ...trackCommands,
];

export function handleHelp(msg: Message, args: string): void {
    const availableCommands = Commands.filter((c) => {
        if (c.discordOnly && (msg as any).platform === 'uproar') {
            return false;
        }

        if (c.primaryCommand.disabled) {
            return false;
        }

        if (c.hidden && !canAccessCommand(msg, false)) {
            return false;
        }

        return true;
    })

    if (args !== '') {
        for (const c of availableCommands) {
            if (c.aliases.includes(args)) {
                const callString = config.prefix + args;

                let examples = [{
                    value: args,
                }]

                if (c.primaryCommand.examples && c.primaryCommand.examples.length > 0) {
                    examples = c.primaryCommand.examples;
                }

                if (c.subCommands && c.subCommands.length > 0) {
                    for (const subCommand of c.subCommands) {
                        if (subCommand.examples && !subCommand.disabled) {
                            examples = examples.concat(subCommand.examples);
                        }
                    }
                }

                let description = c.primaryCommand.description;

                if (c.primaryCommand.helpDescription) {
                    description = c.primaryCommand.helpDescription;
                } else if (c.primaryCommand.helpDescriptionFunc) {
                    description = c.primaryCommand.helpDescriptionFunc();
                }

                const embed = new EmbedBuilder()
                    .setTitle(callString)
                    .setDescription(description);

                embed.addFields(examples.map((e: any) => {
                    return {
                        name: e.name || 'Example',
                        value: `\`${config.prefix}${e.value}\``,
                    }
                }));

                if (c.relatedCommands && c.relatedCommands.length > 0) {
                    embed.addFields({
                        name: 'Related commands',
                        value: c.relatedCommands.map((x) => `\`${config.prefix + x}\``).join(', '),
                    });
                }

                if (c.aliases.length > 1) {
                    embed.addFields({
                        name: 'Aliases',
                        value: c.aliases.map((x) => `\`${config.prefix + x}\``).join(', '),
                    });
                }

                if ('send' in msg.channel) {
                    msg.channel.send({
                        embeds: [embed],
                    });
                }

                return;
            }
        }
    }

    const embed = new EmbedBuilder()
        .setTitle('Available commands')
        .setDescription(`Enter \`${config.prefix}command help\` for more info and examples on a specific command`);

    const pages = new Paginate({
        sourceMessage: msg,
        itemsPerPage: 9,
        displayType: DisplayType.EmbedFieldData,
        data: availableCommands,
        embed: embed,
        displayFunction: (item: Command) => {
            return {
                name: config.prefix + item.aliases[0],
                value: item.primaryCommand.description,
                inline: true,
            };
        },
    });

    pages.sendMessage();
}
