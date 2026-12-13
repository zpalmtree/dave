import { PrivacyAwareHistoryCache } from './Privacy.js';
import {
    Message,
    AttachmentBuilder,
} from 'discord.js';
import {
    GoogleGenAI,
    HarmCategory,
    HarmBlockThreshold,
    type GenerateContentResponse,
    type GenerateImagesResponse,
    type Part,
    type SafetySetting,
} from '@google/genai';
import { config } from './Config.js';
import {
    replyLongMessage,
    trySendTyping,
} from './Utilities.js';
import { formatProviderApiError } from './ApiErrors.js';
import { recordTokenSpend } from './TokenSpend.js';
import { AI_MODELS } from './AIModels.js';
import { inlineImageReferences, InlineImage, readAIImageContext } from './AIImageReferences.js';
import { classifyPromptTease } from './PromptTease.js';

function recordGeminiUsage(
    model: string,
    usageMetadata: GenerateContentResponse['usageMetadata'],
    images: number = 0,
): void {
    if (!usageMetadata && images === 0) {
        return;
    }

    const cachedTokens = usageMetadata?.cachedContentTokenCount ?? 0;
    // Images are billed separately at the requested 1K resolution.
    const imageTokens = (usageMetadata?.candidatesTokensDetails || [])
        .filter(value => String(value.modality).toUpperCase() === 'IMAGE')
        .reduce((sum, value) => sum + Number(value.tokenCount || 0), 0)
        || images * 1120;

    recordTokenSpend({
        model,
        inputTokens: (usageMetadata?.promptTokenCount ?? 0) - cachedTokens,
        outputTokens: Math.max(0, (usageMetadata?.candidatesTokenCount ?? 0) - imageTokens)
            + (usageMetadata?.thoughtsTokenCount ?? 0),
        cacheReadTokens: cachedTokens,
        images,
    });
}

// Define interfaces for our handler
interface GeminiOptions {
    systemPrompt?: string;
    temperature?: number;
    maxOutputTokens?: number;
    imageOnly?: boolean;
    timeoutMs?: number;
}

// Hardcoded banned users list
const BANNED_USERS = ['663270358161293343'];

// Users exempt from image generation rate limits (in addition to god user)
const RATE_LIMIT_EXEMPT_USERS = ['283097824021839873', '590587699795329045', '518203238474973193'];

// Rate limiting for image generation: 3 requests per 5 minutes per user
const IMAGE_RATE_LIMIT = { maxRequests: 3, windowMs: 5 * 60 * 1000 };
const imageRateLimitMap = new Map<string, number[]>();

function checkImageRateLimit(userId: string): { allowed: boolean; retryAfterMs: number } {
    const now = Date.now();
    const timestamps = imageRateLimitMap.get(userId) || [];
    const recent = timestamps.filter(t => now - t < IMAGE_RATE_LIMIT.windowMs);
    imageRateLimitMap.set(userId, recent);

    if (recent.length >= IMAGE_RATE_LIMIT.maxRequests) {
        const oldestInWindow = recent[0];
        const retryAfterMs = IMAGE_RATE_LIMIT.windowMs - (now - oldestInWindow);
        return { allowed: false, retryAfterMs };
    }

    recent.push(now);
    imageRateLimitMap.set(userId, recent);
    return { allowed: true, retryAfterMs: 0 };
}

// Initialize the Gemini API client
const genAI = new GoogleGenAI({
    apiKey: config.geminiApiKey,
    // v1alpha is needed for Gemini 3 image/text models.
    apiVersion: 'v1alpha',
});

const TEXT_MODEL = AI_MODELS.geminiChat;
const IMAGE_MODEL = AI_MODELS.geminiImage;

const SAFETY_SETTINGS: SafetySetting[] = [
    {
        category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,
        threshold: HarmBlockThreshold.BLOCK_NONE
    },
    {
        category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
        threshold: HarmBlockThreshold.BLOCK_NONE
    },
    {
        category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,
        threshold: HarmBlockThreshold.BLOCK_NONE
    },
    {
        category: HarmCategory.HARM_CATEGORY_HARASSMENT,
        threshold: HarmBlockThreshold.BLOCK_NONE
    },
    {
        category: HarmCategory.HARM_CATEGORY_CIVIC_INTEGRITY,
        threshold: HarmBlockThreshold.BLOCK_NONE
    },
];

// Cache for conversation history
const chatHistoryCache = new PrivacyAwareHistoryCache<any[]>();

function geminiParts(text: string, images: InlineImage[]): Part[] {
    return [{ text }, ...images.map(inlineData => ({ inlineData }))];
}

/**
 * Get user-friendly message for safety rejections
 * @param {string} safetyReason - The safety reason type
 * @param {boolean} imageOnly - Whether this was an image generation request
 * @returns {string} - User-friendly error message
 */
function formatGeminiSafetyRatings(candidate?: unknown): string | undefined {
    const ratings = (candidate as any)?.safetyRatings;
    if (!Array.isArray(ratings)) return undefined;

    const details = ratings
        .filter((rating: any) => rating?.blocked || (rating?.probability && rating.probability !== 'NEGLIGIBLE'))
        .map((rating: any) => {
            const category = rating?.category || 'unknown category';
            const probability = rating?.probability ? `: ${rating.probability}` : '';
            const blocked = rating?.blocked ? ' blocked' : '';
            return `${category}${probability}${blocked}`;
        });

    return details.length > 0 ? details.join('; ') : undefined;
}

function getSafetyErrorMessage(safetyReason: string, imageOnly: boolean, candidate?: unknown): string {
    const details = formatGeminiSafetyRatings(candidate);
    const detailText = details ? ` Details: ${details}.` : '';

    switch (safetyReason) {
        case 'IMAGE_SAFETY':
            return `The Gemini API refused to generate this image (${safetyReason}).${detailText} Please try a different image description.`;
        case 'TEXT_SAFETY':
            return `The Gemini API refused to process this text content (${safetyReason}).${detailText} Please try rephrasing your request.`;
        case 'SAFETY':
            return imageOnly
                ? `The Gemini API refused to generate this image (${safetyReason}).${detailText} Try a different description.`
                : `The Gemini API refused to respond to this request (${safetyReason}).${detailText} Please try a different prompt.`;
        default:
            return `The Gemini API rejected this request (${safetyReason}).${detailText} Please try again with different content.`;
    }
}

function formatGeminiError(error: any, action: string): string {
    return formatProviderApiError({
        provider: 'Gemini',
        error,
        fallback: `Gemini API failed while ${action}.`,
    });
}

function formatGeminiSafetyAttributes(attributes?: unknown): string | undefined {
    const categories = (attributes as any)?.categories;
    if (!Array.isArray(categories) || categories.length === 0) return undefined;

    return categories
        .filter((category: unknown): category is string => typeof category === 'string' && category.trim().length > 0)
        .join(', ');
}

function formatGeminiPromptBlockReason(reason: string): string {
    switch (reason) {
        case 'SAFETY':
        case 'IMAGE_SAFETY':
        case 'PROHIBITED_CONTENT':
            return 'Prompt rejected by content moderation.';
        case 'BLOCKLIST':
            return 'Prompt rejected by Gemini blocklist.';
        case 'MODEL_ARMOR':
            return 'Prompt rejected by Model Armor.';
        case 'JAILBREAK':
            return 'Prompt rejected as a jailbreak attempt.';
        default:
            return `Prompt rejected: ${reason}.`;
    }
}

function formatGeminiFinishReason(reason: string): string {
    switch (reason) {
        case 'SAFETY':
        case 'IMAGE_SAFETY':
        case 'IMAGE_PROHIBITED_CONTENT':
        case 'PROHIBITED_CONTENT':
            return 'Generated image rejected by content moderation.';
        case 'BLOCKLIST':
            return 'Generated image rejected by Gemini blocklist.';
        case 'NO_IMAGE':
            return 'Gemini did not return an image; prompt likely rejected by content moderation.';
        case 'RECITATION':
            return 'Gemini stopped generation due to recitation policy.';
        case 'LANGUAGE':
            return 'Gemini stopped generation due to unsupported language.';
        case 'MAX_TOKENS':
            return 'Gemini stopped generation after reaching the token limit.';
        default:
            return `Gemini stopped generation: ${reason}.`;
    }
}

function extractGeminiResponseText(response: GenerateContentResponse): string | undefined {
    const parts = response.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return undefined;

    const text = parts
        .map((part: Part) => part.text)
        .filter((partText): partText is string => typeof partText === 'string' && partText.trim().length > 0)
        .join('\n')
        .trim();

    return text.length > 0 ? text : undefined;
}

function formatGeminiImageResponseError(
    response: GenerateContentResponse | GenerateImagesResponse | undefined,
): string | undefined {
    if (!response) return 'Gemini API returned no response.';

    if ('generatedImages' in response && response.generatedImages) {
        const filteredReasons = response.generatedImages
            .map((image) => image?.raiFilteredReason)
            .filter((reason): reason is string => typeof reason === 'string' && reason.trim().length > 0);
        if (filteredReasons.length > 0) {
            return [...new Set(filteredReasons)].join('; ');
        }

        const safetyDetails = formatGeminiSafetyAttributes(response.positivePromptSafetyAttributes);
        if (safetyDetails) {
            return `Prompt rejected by content moderation: ${safetyDetails}.`;
        }
    }

    if ('promptFeedback' in response && response.promptFeedback) {
        const { blockReason, blockReasonMessage } = response.promptFeedback;
        if (typeof blockReasonMessage === 'string' && blockReasonMessage.trim().length > 0) {
            return blockReasonMessage.trim();
        }
        if (typeof blockReason === 'string' && blockReason.trim().length > 0) {
            return formatGeminiPromptBlockReason(blockReason);
        }

        const safetyDetails = formatGeminiSafetyRatings(response.promptFeedback);
        if (safetyDetails) {
            return `Prompt rejected by content moderation: ${safetyDetails}.`;
        }
    }

    if ('candidates' in response && response.candidates) {
        for (const candidate of response.candidates) {
            const finishMessage = candidate.finishMessage;
            if (typeof finishMessage === 'string' && finishMessage.trim().length > 0) {
                return finishMessage.trim();
            }

            const finishReason = candidate.finishReason;
            if (typeof finishReason === 'string' && finishReason.trim().length > 0 && finishReason !== 'STOP') {
                return formatGeminiFinishReason(finishReason);
            }

            const safetyDetails = formatGeminiSafetyRatings(candidate);
            if (safetyDetails) {
                return `Generated image rejected by content moderation: ${safetyDetails}.`;
            }
        }

        const responseText = extractGeminiResponseText(response);
        if (responseText) {
            return responseText;
        }
    }

    return 'Gemini API returned no generated image.';
}

/**
 * Handle Gemini chat requests with history support and integrated image generation
 * @param {Message} msg - Discord message object
 * @param {string} args - Message content
 * @param {GeminiOptions} options - Additional options
 * @returns {Promise<void>}
 */
export async function handleGemini(msg: Message, args: string, options: GeminiOptions = {}): Promise<void> {
    try {
        const {
            systemPrompt = "You are Gemini, a helpful and versatile AI. You can provide both text responses and generate images. Keep responses concise and informative.",
            // Gemini 4 Carbon's thinking shares this budget with the reply.
            maxOutputTokens = 8192,
            imageOnly = false // When true, prioritize image output with minimal text
        } = options;

        // Check for banned users using hardcoded list
        if (BANNED_USERS.includes(msg.author.id)) {
            await msg.reply("Sorry, this function has been disabled for your user.");
            return;
        }

        const replyMsgId = msg.reference?.messageId;
        const history = (replyMsgId && chatHistoryCache.get(replyMsgId)) || [];
        // Cached chat history does not contain the bot's attached generated images.
        const { message: contextMessage, imageURLs, error } = await readAIImageContext(msg);
        if (error) {
            await msg.reply(error);
            return;
        }

        // Adjust the prompt based on whether this is image-only mode
        let effectivePrompt = args.trim();
        if (imageOnly && !effectivePrompt.toLowerCase().startsWith("generate") &&
            !effectivePrompt.toLowerCase().startsWith("create")) {
            effectivePrompt = "Generate an image of " + effectivePrompt;
        }

        // Add replied message context if present
        let fullPrompt = effectivePrompt;
        if (!history.length && contextMessage?.content?.trim()) {
            fullPrompt = contextMessage.content.trim() + '\n' + effectivePrompt;
        }

        // Route image-only requests to the image model directly
        if (imageOnly) {
            const promptTease = classifyPromptTease(fullPrompt);
            // Check rate limit (god user and exempt users are exempt)
            if (msg.author.id !== config.god && !RATE_LIMIT_EXEMPT_USERS.includes(msg.author.id)) {
                const rateCheck = checkImageRateLimit(msg.author.id);
                if (!rateCheck.allowed) {
                    const retryMinutes = Math.ceil(rateCheck.retryAfterMs / 60000);
                    await msg.reply(`You've reached the image generation limit (3 per 5 minutes). Try again in ~${retryMinutes} minute${retryMinutes !== 1 ? 's' : ''}.`);
                    return;
                }
            }

            const imagePaths = await generateSingleImage(fullPrompt, options, await inlineImageReferences(imageURLs));
            if (imagePaths.length === 0) {
                await msg.reply("I couldn't generate an image for that request. Please try a different description.");
                return;
            }

            const attachments = imagePaths.map((imagePath) => new AttachmentBuilder(imagePath)
                .setName(imagePath.split('/').pop() || 'generated-image.png'));

            const tease = await promptTease;
            await msg.reply({
                files: attachments.map(attachment => attachment.setSpoiler(Boolean(tease))),
                ...(tease ? { content: tease } : {}),
            });

            for (const imagePath of imagePaths) {
                const fs = await import('fs/promises');
                await fs.unlink(imagePath).catch(console.error);
            }
            return;
        }

        const contentParts = geminiParts(fullPrompt, await inlineImageReferences(imageURLs));

        const chat = genAI.chats.create({
            model: TEXT_MODEL,
            config: {
                maxOutputTokens,
                safetySettings: SAFETY_SETTINGS,
            },
            history: history.length > 0 ? history : [{
                role: "user",
                parts: [{ text: systemPrompt }]
            }]
        });

        const response = await chat.sendMessage({ message: contentParts });

        recordGeminiUsage(TEXT_MODEL, response.usageMetadata);

        // Check for safety finish reasons directly in candidates
        if (response.candidates && response.candidates.length > 0) {
            for (const candidate of response.candidates) {
                const finishReason = candidate.finishReason as string;
                if (finishReason === 'SAFETY' ||
                    finishReason === 'IMAGE_SAFETY' ||
                    finishReason === 'TEXT_SAFETY') {
                    await msg.reply(getSafetyErrorMessage(finishReason, imageOnly, candidate));
                    return;
                }
            }
        }

        const responseText = response.text?.trim() || "";
        const imagePaths = await processResponseImages(response);
        const hasImages = imagePaths.length > 0;

        // If we have no text and no images, check for candidates with safety issues again
        if (!responseText && !hasImages && response.candidates && response.candidates.length > 0) {
            for (const candidate of response.candidates) {
                const finishReason = candidate.finishReason as string;
                if (finishReason === 'SAFETY' ||
                    finishReason === 'IMAGE_SAFETY' ||
                    finishReason === 'TEXT_SAFETY') {
                    await msg.reply(getSafetyErrorMessage(finishReason, imageOnly, candidate));
                    return;
                }
            }
        }

        let replyMessage;
        const attachments = [];

        for (const imagePath of imagePaths) {
            const attachment = new AttachmentBuilder(imagePath)
                .setName(imagePath.split('/').pop() || 'generated-image.png');

            attachments.push(attachment);
        }

        if (responseText) {
            if (responseText.length > 1999) {
                const replies = await replyLongMessage(msg, responseText, { files: attachments });
                if (replies.length > 0) {
                    replyMessage = replies[0];
                }
            } else {
                replyMessage = await msg.reply({
                    files: attachments,
                    content: responseText,
                });
            }
        } else if (attachments.length > 0) {
            replyMessage = await msg.reply({
                files: attachments,
            });
        } else {
            console.log("Empty response details:", response);

            let errorMessage = "The Gemini API returned an empty response. Please try rephrasing or simplifying your prompt.";

            if (response && response.candidates && response.candidates.length > 0) {
                const finishReason = response.candidates[0].finishReason as string;
                if (finishReason && finishReason !== 'STOP') {
                    errorMessage = `The Gemini API couldn't complete this request (${finishReason}). Please try a different prompt.`;
                }
            }

            replyMessage = await msg.reply(errorMessage);
        }

        for (const imagePath of imagePaths) {
            const fs = await import('fs/promises');
            await fs.unlink(imagePath).catch(console.error);
        }

        // The current parts already contain any uncached reply text and images.
        const updatedHistory = [...history];
        updatedHistory.push({
            role: "user",
            parts: contentParts
        });

        const responseParts: any[] = [];
        if (responseText) {
            responseParts.push({ text: responseText });
        }

        if (hasImages) {
            responseParts.push({ text: "[IMAGE GENERATED]" });
        }

        updatedHistory.push({
            role: "model",
            parts: responseParts
        });

        if (replyMessage) {
            chatHistoryCache.set(replyMessage.id, updatedHistory);
        }
    } catch (error: any) {
        console.error("Error in Gemini handler:", error);

        await msg.reply(formatGeminiError(error, "processing your request"));
    }
}

/**
 * Save a base64 image to a temporary file and return its path
 * @param {string} base64Data - Base64 encoded image data
 * @param {string} mimeType - MIME type of the image
 * @returns {Promise<string>} - Path to the saved file
 */
async function saveBase64ImageToFile(base64Data: string, mimeType: string): Promise<string> {
    const fs = await import('fs/promises');
    const path = await import('path');
    const crypto = await import('crypto');

    // Generate a random filename
    const randomName = crypto.randomBytes(16).toString('hex');
    const extension = mimeType.split('/')[1] || 'png';
    const filename = `gemini_${randomName}.${extension}`;
    const { tmpdir } = await import('os');
    const tempDir = tmpdir();
    const filePath = path.join(tempDir, filename);

    // Create temp directory if it doesn't exist
    try {
        await fs.mkdir(tempDir, { recursive: true });
    } catch (error: any) {
        if (error.code !== 'EEXIST') throw error;
    }

    // Decode and save the image
    const buffer = Buffer.from(base64Data, 'base64');
    await fs.writeFile(filePath, buffer);

    return filePath;
}

/**
 * Process and extract images from Gemini response
 * @param {any} response - Gemini API response
 * @returns {Promise<Array<string>>} - Array of paths to saved images
 */
async function processResponseImages(response: GenerateContentResponse | GenerateImagesResponse | undefined): Promise<string[]> {
    const imagePaths: string[] = [];

    if (!response) {
        return imagePaths;
    }

    // Handle image responses from generateImages/editImage
    if ('generatedImages' in response && response.generatedImages) {
        for (const generated of response.generatedImages) {
            const imageData = generated?.image;
            if (imageData?.imageBytes && imageData.mimeType?.startsWith('image/')) {
                const imagePath = await saveBase64ImageToFile(imageData.imageBytes, imageData.mimeType);
                imagePaths.push(imagePath);
            }
        }
        return imagePaths;
    }

    // Handle inline images from content responses
    const processParts = async (parts?: Part[]) => {
        if (!parts) return;
        for (const part of parts) {
            if (part.inlineData && part.inlineData.mimeType?.startsWith('image/') && part.inlineData.data) {
                const imagePath = await saveBase64ImageToFile(part.inlineData.data, part.inlineData.mimeType);
                imagePaths.push(imagePath);
            }
        }
    };

    if ('candidates' in response) {
        const candidates = response.candidates || [];
        for (const candidate of candidates) {
            await processParts(candidate.content?.parts);
        }
    }

    return imagePaths;
}

/**
 * Generate a single image using Gemini with timeout
 * @param {string} prompt - The image description
 * @param {GeminiOptions} options - Additional options
 * @param {InlineImage[]} sourceImages - Optional array of source images for editing
 * @returns {Promise<string[]>} - Array of paths to saved images
 */
async function generateSingleImage(
    prompt: string,
    options: GeminiOptions = {},
    sourceImages: InlineImage[] = []
): Promise<string[]> {
    const timeoutMs = options.timeoutMs || 120_000;

    let timer: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<string[]>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Image generation timed out")), timeoutMs);
    });

    const generationPromise = async (): Promise<string[]> => {
        const imageOptions: GeminiOptions = {
            temperature: options.temperature || 1,
            imageOnly: true,
            systemPrompt: options.systemPrompt || "You are an artistic image generator. Focus on creating detailed, high-quality images based on the user's description with minimal explanatory text."
        };

        let effectivePrompt = prompt.trim();
        if (sourceImages && sourceImages.length > 0) {
            // For image editing, use the prompt directly as instructions for editing
            if (!effectivePrompt.toLowerCase().includes("edit") &&
                !effectivePrompt.toLowerCase().includes("modify") &&
                !effectivePrompt.toLowerCase().includes("change")) {
                effectivePrompt = sourceImages.length === 1
                    ? "Edit this image to " + effectivePrompt
                    : "Edit these images to " + effectivePrompt;
            }
        } else if (!effectivePrompt.toLowerCase().startsWith("generate") &&
                  !effectivePrompt.toLowerCase().startsWith("create")) {
            effectivePrompt = "Generate an image of " + effectivePrompt;
        }

        if (imageOptions.systemPrompt) {
            effectivePrompt = `${imageOptions.systemPrompt}\n${effectivePrompt}`;
        }

        const parts = geminiParts(effectivePrompt, sourceImages);
        const response = await genAI.models.generateContent({
            model: IMAGE_MODEL,
            contents: [{ role: 'user', parts }],
            config: {
                temperature: imageOptions.temperature,
                topP: 0.95,
                responseModalities: ['IMAGE'],
                imageConfig: {
                    aspectRatio: '1:1',
                    imageSize: '1K',
                },
                safetySettings: SAFETY_SETTINGS,
                systemInstruction: imageOptions.systemPrompt ? { role: 'system', parts: [{ text: imageOptions.systemPrompt }]} : undefined,
            },
        });

        const imagePaths = await processResponseImages(response);

        recordGeminiUsage(IMAGE_MODEL, response.usageMetadata, imagePaths.length);

        if (imagePaths.length > 0) {
            return imagePaths;
        }

        throw new Error(formatGeminiImageResponseError(response));
    };

    return Promise.race([generationPromise(), timeoutPromise]).finally(() => clearTimeout(timer));
}

/**
 * Handle Gemini image generation with multiple images
 * @param {Message} msg - Discord message object
 * @param {string} args - Message content
 * @returns {Promise<void>}
 */
export async function handleGeminiImageGen(msg: Message, args: string): Promise<void> {
    // Create an array to track created image paths for cleanup
    const allImagePaths: string[] = [];

    try {
        // Check rate limit (god user and exempt users are exempt)
        if (msg.author.id !== config.god && !RATE_LIMIT_EXEMPT_USERS.includes(msg.author.id)) {
            const rateCheck = checkImageRateLimit(msg.author.id);
            if (!rateCheck.allowed) {
                const retryMinutes = Math.ceil(rateCheck.retryAfterMs / 60000);
                await msg.reply(`You've reached the image generation limit (3 per 5 minutes). Try again in ~${retryMinutes} minute${retryMinutes !== 1 ? 's' : ''}.`);
                return;
            }
        }

        await trySendTyping(msg.channel);

        const { message: contextMessage, imageURLs, error } = await readAIImageContext(msg);
        if (error) {
            await msg.reply(error);
            return;
        }
        const fullPrompt = contextMessage?.content?.trim() ? contextMessage.content.trim() + '\n' + args : args;
        const images = await inlineImageReferences(imageURLs);
        const promptTease = classifyPromptTease(fullPrompt);
        allImagePaths.push(...await generateSingleImage(fullPrompt, { temperature: 1 }, images));

        // Create attachments for Discord
        const attachments = [];
        for (const imagePath of allImagePaths) {
            const attachment = new AttachmentBuilder(imagePath)
                .setName(imagePath.split('/').pop() || 'generated-image.png');
            attachments.push(attachment);
        }

        const tease = await promptTease;
        await msg.reply({
            files: attachments.map(attachment => attachment.setSpoiler(Boolean(tease))),
            ...(tease ? { content: tease } : {}),
        });
    } catch (error: unknown) {
        console.error("Error in Gemini image generation:", error);
        await msg.reply(formatGeminiError(error, "generating images"));
    } finally {
        // Clean up temporary files
        for (const imagePath of allImagePaths) {
            const fs = await import('fs/promises');
            await fs.unlink(imagePath).catch(err => {
                console.error(`Failed to delete temp file ${imagePath}:`, err);
            });
        }
    }
}

/**
 * Handle adding captions to images
 * @param {Message} msg - Discord message object
 * @param {string} args - Message content (caption text)
 * @returns {Promise<void>}
 */
export async function handleGeminiCaption(msg: Message, args: string): Promise<void> {
    // Create an array to track created image paths for cleanup
    const imagePaths: string[] = [];

    try {
        if (!args || args.trim() === '') {
            await msg.reply("Please provide caption text. Example usage: `!caption This is my vacation photo`");
            return;
        }

        await trySendTyping(msg.channel);

        const { imageURLs, error } = await readAIImageContext(msg);
        if (error) {
            await msg.reply(error);
            return;
        }
        if (imageURLs.length === 0) {
            await msg.reply("Please provide an image to add a caption to. You can upload an image with your command or reply to a message containing an image.");
            return;
        }

        const images = await inlineImageReferences(imageURLs);

        // Create a specific prompt for adding captions
        const captionText = args.trim();
        const layout = images.length > 1
            ? 'Create one composition incorporating the main subjects of all supplied images in order. Apply the caption once. '
            : '';
        const captionPrompt = `${layout}Add the following text as a visible caption directly ON this image (not as a separate image or description):

"${captionText}"

The caption should be:
1. Clearly visible and readable
2. Properly positioned (preferably at the bottom, top, or where it fits best)
3. Have sufficient contrast with the background (add shadow, outline, or background to text if needed)
4. Match the style/mood of the image
5. Use an appropriate font size and style

        IMPORTANT: DO NOT describe what you're doing or explain your process. ONLY generate the image with the caption text overlaid.`;

        // Initialize model with specific caption settings
        const systemPrompt = "You are an expert at adding text captions directly onto images. You always position text in visually appealing ways, ensure readability, and never return images without the requested caption text visibly overlaid on them.";

        const generatedImagePaths = await generateSingleImage(captionPrompt, {
            temperature: 1,
            systemPrompt,
        }, images);

        imagePaths.push(...generatedImagePaths);

        if (imagePaths.length === 0) {
            await msg.reply("I couldn't add a caption to the image. This might be due to content guidelines or technical limitations. Please try a different image or caption text.");
            return;
        }

        // Create attachment for Discord
        const attachments = [];
        for (const imagePath of imagePaths) {
            const attachment = new AttachmentBuilder(imagePath)
                .setName(imagePath.split('/').pop() || 'captioned-image.png');
            attachments.push(attachment);
        }

        // Send the captioned image
        await msg.reply({
            files: attachments,
            content: "Here's your image with the caption added:",
        });
    } catch (error: unknown) {
        console.error("Error in Gemini caption:", error);
        await msg.reply(formatGeminiError(error, "adding the caption"));
    } finally {
        // Clean up temporary files
        for (const imagePath of imagePaths) {
            const fs = await import('fs/promises');
            await fs.unlink(imagePath).catch(err => {
                console.error(`Failed to delete temp file ${imagePath}:`, err);
            });
        }
    }
}

// Export additional functions as needed for your Discord bot
export default {
    handleGemini,
    handleGeminiImageGen,
    handleGeminiCaption
};
