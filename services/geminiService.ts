import { GoogleGenAI, Type } from "@google/genai";

const getClient = () => {
  const apiKey = process.env.API_KEY;
  if (!apiKey) {
    throw new Error("API Key not found");
  }
  return new GoogleGenAI({ apiKey });
};

export const generateBackgroundImage = async (prompt: string): Promise<string> => {
  const ai = getClient();
  
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash-image',
    contents: {
      parts: [
        {
          text: `Generate a cinematic, atmospheric 4k wallpaper. Style: ${prompt}. No text.`,
        },
      ],
    },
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

export const generateStoryboardFromAudio = async (audioBase64: string, mimeType: string): Promise<any[]> => {
  const ai = getClient();
  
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
            3. 'prompt': A highly descriptive, artistic visual prompt for an image generator that captures the mood of this specific section. Ensure visual continuity/theme across prompts but vary the intensity/camera angle.
            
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
