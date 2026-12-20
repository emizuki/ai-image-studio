# AI Image Studio

AI Image Studio lets you generate and edit images in your browser with OpenAI or Google Gemini.

[Open AI Image Studio](https://image-studio.emizuki.com/), add your key under **API keys**, then choose the matching provider under **AI model**.

Start with a prompt to generate an image, or drop one onto the canvas to edit it. Press `B` to mask an area or `M` to sketch a guide. Describe the change and click **Apply edit**.

![AI Image Studio with a red circle marking where to add a sun above Mount Fuji](assets/ai-image-studio.webp)

The red circle on [Hokusai’s *The Great Wave*](https://www.metmuseum.org/art/collection/search/45434) is a guide drawn with the markup brush. **Export** leaves out masks and markup.

## Keys and history

Your browser sends prompts and input images directly to the selected provider. API charges may apply. Keys are stored unencrypted in your browser, so use a restricted key with a spending limit.

**Library** saves results and prompts in this browser. Open a result in a new workspace tab to try another edit, or export a backup before clearing site data. Backups don’t include API keys.

## Run locally

With Node.js 24 and npm installed, run:

```sh
npm ci
npm run dev
```

To deploy on Cloudflare Pages, use `npm run build` as the build command and `dist` as the output directory.
