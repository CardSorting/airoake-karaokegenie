import { GoogleGenAI, Type } from "@google/genai";

const getClient = () => {
  const apiKey = process.env.API_KEY;
  if (!apiKey) {
    throw new Error("API Key not found");
  }
  return new GoogleGenAI({ apiKey });
};

export const generateBackgroundImage = async (prompt: string, aspectRatio: string): Promise<string> => {
  const ai = getClient();
  
  // Upgrade to Pro Image model for cinematic quality
  // Note: 1K resolution is used for balance of speed and quality in the web preview
  const response = await ai.models.generateContent({
    model: 'gemini-3-pro-image-preview',
    contents: {
      parts: [
        {
          text: `Generate a high-quality 4k wallpaper. Style: ${prompt}. No text.`,
        },
      ],
    },
    config: {
        imageConfig: {
            imageSize: '1K',
            aspectRatio: aspectRatio as any
        }
    }
  });

  for (const part of response.candidates?.[0]?.content?.parts || []) {
    if (part.inlineData) {
      return `data:image/png;base64,${part.inlineData.data}`;
    }
  }

  throw new Error("No image generated");
};

export const generateLrcFromAudio = async (audioBase64: string, mimeType: string): Promise<string> => {
  const ai = getClient();
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: {
      parts: [
        {
            text: "Listen to this audio. Transcribe the lyrics and format them as a standard LRC file. Timestamps must be extremely accurate to the vocals [mm:ss.xx]. Return ONLY the LRC content, no code blocks."
        },
        {
          inlineData: {
            mimeType: mimeType,
            data: audioBase64
          }
        }
      ]
    },
  });

  let text = response.text || "";
  text = text.replace(/```lrc/g, '').replace(/```/g, '').trim();
  return text;
};

export const generateStoryboardFromAudio = async (audioBase64: string, mimeType: string, style: string): Promise<any[]> => {
  const ai = getClient();
  
  // Expand custom style description if needed
  let stylePrompt = style;
  if (style === "Kawaii MEOWACC") {
      stylePrompt = "MEOWACC style: playful, kawaii-tech visual language blending pastel Y2K internet aesthetics with cozy cat-themed charm. Early-2000s web culture reborn, soft gradients, bubbly shapes, expressive neko energy. Pastel color palettes (pinks, blues, lavenders, creams), rounded shapes, soft glow effects, sparkles. Cat motifs (ears, paws, whiskers) as visual accents.";
  }

  // We ask for a structured JSON response defining the visual scenes
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: {
      parts: [
        {
            text: `Listen to this song. Break it down into 8 to 12 distinct musical sections (e.g., Intro, Verse 1, Chorus, Bridge, Outro) based on mood/tempo changes. 
            For each section, provide:
            1. 'time': Start time in seconds (number).
            2. 'description': Name of section (string).
            3. 'prompt': A highly descriptive, artistic visual prompt for an image generator that captures the mood of this specific section.
            
            GUIDELINES:
            - VISUAL STYLE: ${stylePrompt}. 8k resolution, high fidelity.
            - CAMERA WORK: Vary camera angles significantly between sections. Use keywords like "Wide establishing shot", "Extreme close-up", "Dutch angle", "Overhead drone shot", "Low angle looking up".
            - PROGRESSION: The visual intensity should match the song's energy.
            - THEME: Maintain a cohesive narrative theme but change the perspective and environment dynamics.
            
            Return raw JSON.`
        },
        {
          inlineData: {
            mimeType: mimeType,
            data: audioBase64
          }
        }
      ]
    },
    config: {
        responseMimeType: "application/json",
        responseSchema: {
            type: Type.ARRAY,
            items: {
                type: Type.OBJECT,
                properties: {
                    time: { type: Type.NUMBER },
                    description: { type: Type.STRING },
                    prompt: { type: Type.STRING }
                }
            }
        }
    }
  });

  try {
      return JSON.parse(response.text || "[]");
  } catch (e) {
      console.error("Failed to parse storyboard JSON", e);
      return [];
  }
};

// Fallback if we just have text
export const generateLrcFromText = async (rawText: string, songDuration: number): Promise<string> => {
    const ai = getClient();
    const prompt = `Convert these lyrics to LRC format for a ${Math.floor(songDuration)}s song. Distribute lines evenly. Return ONLY LRC content. Lyrics: ${rawText}`;
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: { parts: [{ text: prompt }] },
    });
    return (response.text || "").replace(/```lrc/g, '').replace(/```/g, '').trim();
};