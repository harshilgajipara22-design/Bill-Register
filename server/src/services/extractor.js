import fs from 'node:fs/promises';
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';

// Reads a bill PDF or image with Claude and returns suggested field values.
// The result only pre-fills a review form; nothing is saved until a person confirms it.

const str = { type: ['string', 'null'] };
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['bill_no', 'vendor_name', 'vendor_gstin', 'buyer_gstin', 'bill_date', 'due_date', 'taxable_amount', 'cgst', 'sgst', 'igst', 'cess', 'total_amount', 'items', 'confidence_notes'],
  properties: {
    bill_no: str,
    vendor_name: str,
    vendor_gstin: str,
    buyer_gstin: str,
    bill_date: { type: ['string', 'null'], description: 'YYYY-MM-DD' },
    due_date: { type: ['string', 'null'], description: 'YYYY-MM-DD, null if not printed' },
    taxable_amount: { type: ['string', 'null'], description: 'Plain decimal like 12500.00, no commas or currency' },
    cgst: str, sgst: str, igst: str, cess: str,
    total_amount: str,
    items: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['description', 'hsn_sac', 'quantity', 'rate', 'taxable_amount', 'gst_rate'],
        properties: { description: { type: 'string' }, hsn_sac: str, quantity: str, rate: str, taxable_amount: str, gst_rate: str },
      },
    },
    confidence_notes: { type: 'string', description: 'Fields that were unclear, guessed or missing' },
  },
};

const PROMPT = `This is an Indian GST tax invoice or bill. Extract the fields exactly as printed.
Rules:
- Use null for anything not clearly printed. Never invent or calculate a value that is not on the document, except converting dates to YYYY-MM-DD.
- Amounts: plain decimals with two places, no commas, no currency symbol.
- vendor = the seller who issued the bill; buyer = the party it is billed to.
- GSTINs are 15 characters; copy them exactly.
- In confidence_notes, list every field you were unsure about.`;

export const extractionAvailable = () => Boolean(config.anthropicKey);

export const extractBill = async (filePath, mimeType) => {
  if (!extractionAvailable()) return { fields: null, error: 'Automatic reading is not set up. Please enter the details by hand.' };
  const client = new Anthropic({ apiKey: config.anthropicKey });
  const data = (await fs.readFile(filePath)).toString('base64');
  const source = mimeType === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
    : { type: 'image', source: { type: 'base64', media_type: mimeType, data } };
  try {
    const response = await client.beta.messages.create({
      model: config.anthropicModel,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: [source, { type: 'text', text: PROMPT }] }],
    });
    if (response.stop_reason === 'refusal') return { fields: null, error: 'The document could not be read automatically. Please enter the details by hand.' };
    if (response.stop_reason === 'max_tokens') return { fields: null, error: 'The document was too long to read in full. Please enter the details by hand.' };
    const text = response.content.find((b) => b.type === 'text')?.text;
    if (!text) return { fields: null, error: 'No details were found in the document.' };
    return { fields: JSON.parse(text), error: null };
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return { fields: null, error: 'Reading service is busy. Try again in a minute or enter the details by hand.' };
    if (err instanceof Anthropic.AuthenticationError) return { fields: null, error: 'Reading service key is invalid. Ask your admin to check ANTHROPIC_API_KEY.' };
    if (err instanceof Anthropic.APIError) return { fields: null, error: `Reading service error (${err.status}). Please enter the details by hand.` };
    if (err instanceof SyntaxError) return { fields: null, error: 'The reading result was incomplete. Please enter the details by hand.' };
    throw err;
  }
};
