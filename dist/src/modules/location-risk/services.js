import { createCompletion } from "@anvia/core";
import { model } from "../../utils/openai-config.js";
export async function generatePerspective(context, instructions) {
    try {
        const response = await createCompletion(model, {
            instructions,
            input: context,
            maxTokens: 150,
        });
        const outputText = response.text;
        if (outputText === undefined || outputText === null) {
            throw new Error("response is empty");
        }
        return outputText;
    }
    catch (error) {
        throw error;
    }
}
