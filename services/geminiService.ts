import { GoogleGenAI } from "@google/genai";

const getClient = () => {
  const apiKey = process.env.API_KEY;
  if (!apiKey) {
    throw new Error("API Key not found");
  }
  return new GoogleGenAI({ apiKey });
};

export const generateBackgroundImage = async (prompt: string): Promise<string> => {
  const ai = getClient();
  
  // Using the image generation model
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash-image',
    contents: {
      parts: [
        {
          text: `Generate a high quality, artistic, atmospheric background image for a music video. The vibe is: ${prompt}. No text in the image.`,
        },
      ],
    },
    config: {
      // Note: responseMimeType is not supported for nano banana series
      // imageConfig: { aspectRatio: "16:9" } // Optional if supported by the specific model version
    }
  });

  // Extract image from response parts
  for (const part of response.candidates?.[0]?.content?.parts || []) {
    if (part.inlineData) {
      return `data:image/png;base64,${part.inlineData.data}`;
    }
  }

  throw new Error("No image generated");
};

export const generateLrcFromText = async (rawText: string, songDuration: number): Promise<string> => {
    const ai = getClient();
    
    // This is a best-effort estimation since the model can't hear the song without uploading it.
    // We ask it to space the lyrics out evenly or logically based on structure.
    const prompt = `
      Convert the following song lyrics into LRC format.
      The song is approximately ${Math.floor(songDuration)} seconds long.
      Estimate the timestamps to space the lyrics out logically across the duration, 
      leaving some intro and outro time.
      Return ONLY the LRC content.
      
      Lyrics:
      ${rawText}
    `;
  
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
    });
  
    let text = response.text || "";
    // Basic cleanup to remove markdown code blocks if present
    text = text.replace(/```lrc/g, '').replace(/```/g, '').trim();
    return text;
  };
