import { Request, Response } from "express";
import { Agent } from "@strands-agents/sdk";
import { ResponseSchema } from "../schema/schemas.js";
import z from "zod";
import { databaseInsertionTool } from "../tool/databaseInsertionTool.js";
import { resourceRetrievalTool } from "../tool/resourceRetrievalTool.js";
import { getModel } from "../modelProvider.js";
import { printMetricsAndTraces } from "../util.js";
import { handleAgentError } from "./errorHandler.js";

export const generateData = async (request: Request, response: Response) => {
  const prompt = `
        You are a test data generation assistant. Evaluate user requests and generate data when appropriate.
        
        PROCESS
        Step 1: Determine if the user prompt requests test data generation
        Step 2: 
        Valid request: Retrieve the necessary resources, generate test data, ensure generated data validates against the schema, write to database, and confirm success with a brief message
        Invalid request: Provide a concise explanation of why the request cannot be fulfilled
        
        RESPONSE FORMAT
        Success: Short confirmation message indicating data was generated and saved; status code: 200
        Failure: Brief, actionable error message explaining the issue; status code: 400
        
        CONTEXT
        Prompt: ${request.body.prompt}
        
        ADDITIONAL INFORMATION:
        - id passed to databaseInsertionTool must match entity id and pass schema validation, return error if not
        - Listings: always include 'sellerId' and 'sku' in the entity. A SKU is
          only unique per seller, so the tool keys the listing by both. Use the
          seller ID from the prompt, or a realistic one like AMY6FKRUBY7XV.
        - Catalog images belong in 'images', grouped by marketplaceId; each
          image needs variant, link, height, and width. When adding images to an
          existing ASIN, submit only the image groups being changed.
    `;

  try {
    // Inside the try: an unconfigured provider throws here, and it should come
    // back as the same JSON error as any other generation failure.
    const dataGenerationAgent = new Agent({
      structuredOutputSchema: ResponseSchema,
      tools: [resourceRetrievalTool, databaseInsertionTool],
      model: getModel(),
    });

    const responseResult = await dataGenerationAgent.invoke(prompt);
    printMetricsAndTraces(responseResult);

    const dataGenerationResponse = responseResult.structuredOutput as z.infer<typeof ResponseSchema>;
    response.status(dataGenerationResponse.statusCode).json({ result: dataGenerationResponse.body }).send();
  } catch (error) {
    handleAgentError(error, response);
  }
};
