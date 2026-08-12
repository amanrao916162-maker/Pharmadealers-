import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: "25mb" }));

// Initialize Gemini Client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || "",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

// API Routes
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", app: "Retailio B2B Medicine App", timestamp: new Date().toISOString() });
});

// Gemini AI Order Slip / Written PO Scanner Endpoint
app.post("/api/gemini/parse-order-slip", async (req, res) => {
  try {
    const { imageBase64, mimeType, textInput, availableCatalog } = req.body;

    if (!imageBase64 && !textInput) {
      return res.status(400).json({ error: "Please provide either an order slip image or text list." });
    }

    const systemPrompt = `You are Retailio AI, an expert B2B Pharmaceutical Order Slip Digitizer for Indian Chemists & Wholesalers.
Your task is to analyze handwritten/printed order slips or typed text order lists from chemists and extract structured medicine line items.

Available catalog items in stock for reference:
${JSON.stringify(availableCatalog || [], null, 2)}

Match extracted items to the closest matching item in the available catalog when possible. If an item is not in the catalog, provide its extracted details clearly so the chemist can search or order.
Return a structured JSON list of line items with:
- rawText: string
- matchedMedicineId: string or null
- brandName: string
- genericComposition: string
- requestedQty: number
- confidence: number (0 to 1)
- notes: string (e.g. scheme detected, dosage form, or pack note)`;

    const parts: any[] = [];
    if (imageBase64 && mimeType) {
      parts.push({
        inlineData: {
          data: imageBase64,
          mimeType: mimeType || "image/jpeg",
        },
      });
    }

    const promptText = textInput
      ? `Extract medicine line items from this order list:\n"${textInput}"`
      : "Extract all medicine line items, quantities, and pack sizes from this order slip photo.";

    parts.push({ text: promptText });

    const response = await ai.models.generateContent({
      model: "gemini-3.6-flash",
      contents: { parts },
      config: {
        systemInstruction: systemPrompt,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING, description: "Brief summary of scanned items" },
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  rawText: { type: Type.STRING },
                  matchedMedicineId: { type: Type.STRING },
                  brandName: { type: Type.STRING },
                  genericComposition: { type: Type.STRING },
                  requestedQty: { type: Type.NUMBER },
                  confidence: { type: Type.NUMBER },
                  notes: { type: Type.STRING },
                },
                required: ["rawText", "brandName", "requestedQty"],
              },
            },
          },
          required: ["summary", "items"],
        },
      },
    });

    const jsonText = response.text || "{}";
    const parsedData = JSON.parse(jsonText);
    res.json({ success: true, data: parsedData });
  } catch (error: any) {
    console.error("Error in parse-order-slip:", error);
    res.status(500).json({ error: error.message || "Failed to parse order slip with Gemini AI" });
  }
});

// Gemini AI Box Scanner Endpoint for Wholesaler Fast Listing
app.post("/api/gemini/scan-medicine-box", async (req, res) => {
  try {
    const { imageBase64, mimeType } = req.body;

    if (!imageBase64) {
      return res.status(400).json({ error: "Please provide a medicine box or strip image." });
    }

    const systemPrompt = `You are Pharmadeal AI, an expert Pharmaceutical Box & Strip OCR Scanner for Wholesalers & Distributors in India.
Your job is to inspect an image of a medicine outer box, carton, bottle label, or strip and extract precise structured data for instant catalog listing.

Extract:
- brandName: (e.g. Dolo 650, Augmentin 625 DUO, Pantocid 40)
- composition: (e.g. Paracetamol 650mg, Amoxicillin 500mg + Clavulanic Acid 125mg)
- manufacturer: (e.g. Micro Labs, Cipla, Sun Pharma, Mankind, Alkem)
- dosageForm: One of ('Tablet', 'Capsule', 'Syrup', 'Injection', 'Ointment', 'Drops', 'Sachet')
- packSize: (e.g. '10x15 Tablets', '10x10 Capsules', '100 ml Bottle')
- mrp: Maximum Retail Price in INR (number)
- ptr: Estimated or printed PTR (Price To Retailer) in INR (number). If not explicit, estimate PTR = MRP * 0.75
- pts: Estimated PTS (Price to Stockist) in INR (number). If not explicit, estimate PTS = PTR * 0.90
- gstPercent: GST rate (5, 12, or 18)
- category: One of ('Antibiotics & Anti-Infectives', 'Analgesics & Pain Management', 'Gastrointestinal & Antacids', 'Cardiac & Hypertension', 'Diabetology & Metabolic', 'Respiratory & Anti-Allergic', 'Vitamins & Nutraceuticals', 'Dermatology & Topicals', 'OTC & Healthcare')
- batchNumber: Batch No from label if visible
- expiryDate: Expiry MM/YY from label if visible`;

    const parts: any[] = [
      {
        inlineData: {
          data: imageBase64,
          mimeType: mimeType || "image/jpeg",
        },
      },
      {
        text: "Analyze this medicine packaging photo and extract all product details for instant wholesaler listing on Pharmadeal.",
      },
    ];

    const response = await ai.models.generateContent({
      model: "gemini-3.6-flash",
      contents: { parts },
      config: {
        systemInstruction: systemPrompt,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            brandName: { type: Type.STRING },
            composition: { type: Type.STRING },
            manufacturer: { type: Type.STRING },
            dosageForm: { type: Type.STRING },
            packSize: { type: Type.STRING },
            mrp: { type: Type.NUMBER },
            ptr: { type: Type.NUMBER },
            pts: { type: Type.NUMBER },
            gstPercent: { type: Type.NUMBER },
            category: { type: Type.STRING },
            batchNumber: { type: Type.STRING },
            expiryDate: { type: Type.STRING },
            confidence: { type: Type.NUMBER },
            summary: { type: Type.STRING },
          },
          required: ["brandName", "composition", "manufacturer", "dosageForm", "mrp", "ptr"],
        },
      },
    });

    const jsonText = response.text || "{}";
    const parsedData = JSON.parse(jsonText);
    res.json({ success: true, data: parsedData });
  } catch (error: any) {
    console.error("Error in scan-medicine-box:", error);
    res.status(500).json({ error: error.message || "Failed to scan medicine box with AI" });
  }
});

// Gemini AI B2B Pharma Assistant Endpoint
app.post("/api/gemini/pharma-assistant", async (req, res) => {
  try {
    const { userQuery, contextData } = req.body;

    if (!userQuery) {
      return res.status(400).json({ error: "User query is required" });
    }

    const systemPrompt = `You are Retailio B2B Assistant, an expert Indian Pharmaceutical B2B Copilot for Retail Chemists, Wholesalers (Stockists), and Pharma Distributors.
You assist with:
- Finding medicines by molecule/salt name and suggesting generic substitutes
- Explaining scheme math (e.g. 10+1 free, 12+2 scheme bonus margins, GST calculation)
- Calculating PTR (Price to Retailer), PTS (Price to Stockist), MRP margin %, and GST liability
- Answering questions about credit limits, due dates, stock shortage claims, and return procedures
- Recommending high-selling seasonal medicines (antibiotics, cardiac, analgesics, antacids, vitamins)

Context provided:
${JSON.stringify(contextData || {}, null, 2)}

Provide concise, highly accurate, professional responses tailored for B2B pharma trade in India. Use INR (₹) for money and clear bullet points.`;

    const response = await ai.models.generateContent({
      model: "gemini-3.6-flash",
      contents: userQuery,
      config: {
        systemInstruction: systemPrompt,
      },
    });

    res.json({ success: true, answer: response.text });
  } catch (error: any) {
    console.error("Error in pharma-assistant:", error);
    res.status(500).json({ error: error.message || "Failed to process request with AI Assistant" });
  }
});

async function startServer() {
  // Vite middleware for dev
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Retailio B2B Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
