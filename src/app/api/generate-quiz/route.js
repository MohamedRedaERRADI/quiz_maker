import { NextResponse } from 'next/server';
import { verifyAuth, createUnauthorizedResponse } from '@/lib/apiAuth';

const GEMINI_MODEL = 'gemini-3.1-flash-lite';
const quizInstructions = `Tu es un assistant pédagogique spécialisé dans la génération de quiz.
Génère un quiz adapté au sujet et au niveau donnés.
Retourne uniquement un objet JSON SurveyJS avec un titre (title) et des pages (pages).
Chaque page contient des questions (elements). Chaque question a un type, un nom (name)
unique et un énoncé (title). Types autorisés : radiogroup, checkbox, text, rating,
dropdown, boolean, comment. Ajoute des choix (choices) aux questions à choix multiples
et la bonne réponse (correctAnswer) lorsque la question s'y prête.`;

export async function POST(request) {
  try {
    const auth = await verifyAuth(request);
    if (!auth.authenticated) {
      return createUnauthorizedResponse(auth.error);
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        { success: false, error: 'Configurez GEMINI_API_KEY dans le fichier .env.' },
        { status: 503 }
      );
    }

    const { prompt, niveau } = await request.json();
    const niveauMap = {
      beginner: 'Débutant',
      intermediate: 'Intermédiaire',
      advanced: 'Avancé',
      expert: 'Expert',
    };

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: quizInstructions }] },
          contents: [{ parts: [{ text: `Génère un quiz sur ${prompt} pour niveau ${niveauMap[niveau] || niveau}.` }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
        signal: AbortSignal.timeout(60_000),
      }
    );

    if (!response.ok) {
      console.error('Gemini quiz generation failed with HTTP status', response.status);
      const error = response.status === 429
        ? 'Limite Gemini atteinte. Réessayez plus tard.'
        : 'Gemini a refusé la requête de génération du quiz.';
      return NextResponse.json(
        { success: false, error },
        { status: response.status === 429 ? 429 : 502 }
      );
    }

    const result = await response.json();
    const candidate = result.candidates?.[0];
    const content = candidate?.content?.parts
      ?.filter((part) => !part.thought)
      .map((part) => part.text)
      .join('');

    if (!content || candidate.finishReason !== 'STOP') {
      throw new Error('Gemini returned no complete quiz');
    }

    const surveyData = JSON.parse(content);
    if (!Array.isArray(surveyData?.pages) || !surveyData.pages.length) {
      throw new Error('Gemini returned a quiz without pages');
    }

    return NextResponse.json({ success: true, surveyData });
  } catch (error) {
    console.error('Error generating quiz with Gemini:', error.name);
    return NextResponse.json(
      { success: false, error: 'Impossible de générer le quiz avec Gemini. Réessayez.' },
      { status: 502 }
    );
  }
}
