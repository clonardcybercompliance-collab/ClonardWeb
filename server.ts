import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const app = express();
const PORT = 3000;

// Initialize GoogleGenAI client lazy-loaded/safely
let aiClient: GoogleGenAI | null = null;
function getAi(): GoogleGenAI {
  if (!aiClient) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) {
      throw new Error("GEMINI_API_KEY environment variable is missing.");
    }
    aiClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        }
      }
    });
  }
  return aiClient;
}

app.use(express.json());
app.use("/assets", express.static(path.join(process.cwd(), "public/assets")));

// API health check
app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

// Create standalone Google Meet space
app.post("/api/create-meet", async (req, res) => {
  try {
    const { accessToken } = req.body;
    if (!accessToken) {
      return res.status(400).json({ error: "Missing Google Access Token. Please sign in." });
    }

    const response = await fetch("https://meet.googleapis.com/v2/spaces", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({})
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error("Google Meet API error:", errText);
      return res.status(response.status).json({ error: `Failed to create Meet space: ${errText}` });
    }

    const meetData = await response.json();
    res.json({
      success: true,
      meetingUri: meetData.meetingUri,
      name: meetData.name
    });
  } catch (error: any) {
    console.error("Create Meet endpoint error:", error);
    res.status(500).json({ error: error.message || "Internal server error" });
  }
});

// Helper to send beautiful HTML confirmation email using Google Gmail API
async function sendConfirmationEmail(
  accessToken: string,
  userEmail: string,
  userName: string,
  contactEmail: string,
  meetingDetails: {
    summary: string;
    description: string;
    startDateTime: string;
    meetLink: string;
    htmlLink: string;
  }
) {
  try {
    const formattedDate = new Date(meetingDetails.startDateTime).toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short"
    });

    const emailHtml = `
<div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 16px; background-color: #ffffff; color: #1e293b;">
  <div style="text-align: center; margin-bottom: 24px; border-bottom: 1px solid #f1f5f9; padding-bottom: 20px;">
    <h2 style="color: #4f46e5; margin: 0 0 6px 0; font-size: 24px; font-weight: 800;">Consultation Booked!</h2>
    <p style="color: #64748b; font-size: 14px; margin: 0; font-weight: 500;">Clonard Cyber Compliance Hub</p>
  </div>
  
  <p style="font-size: 15px; line-height: 1.6; margin-top: 0; color: #334155;">
    Hi <strong>${userName}</strong>,
  </p>
  <p style="font-size: 15px; line-height: 1.6; color: #334155;">
    Your compliance advisory consultation has been successfully scheduled on your Google Calendar. Below are the engagement details and access links:
  </p>

  <div style="background-color: #f8fafc; padding: 20px; border-radius: 12px; margin: 24px 0; border: 1px solid #f1f5f9;">
    <h3 style="margin-top: 0; color: #0f172a; font-size: 16px; font-weight: 700; margin-bottom: 12px;">
      ${meetingDetails.summary}
    </h3>
    <p style="color: #475569; font-size: 14px; line-height: 1.5; margin: 0 0 16px 0;">
      ${meetingDetails.description || "Advisory discussion on cybersecurity and standards compliance."}
    </p>
    
    <div style="border-top: 1px dashed #cbd5e1; margin: 16px 0;"></div>
    
    <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #334155;">
      <tr>
        <td style="padding: 6px 0; color: #64748b; font-weight: 600; width: 130px; vertical-align: top;">Date & Time:</td>
        <td style="padding: 6px 0; color: #0f172a; font-weight: 500; vertical-align: top;">${formattedDate}</td>
      </tr>
      ${meetingDetails.meetLink ? `
      <tr>
        <td style="padding: 6px 0; color: #64748b; font-weight: 600; vertical-align: top;">Google Meet Link:</td>
        <td style="padding: 6px 0; vertical-align: top;">
          <a href="${meetingDetails.meetLink}" style="color: #4f46e5; font-weight: 700; text-decoration: none; border-bottom: 1px solid #4f46e5;">
            Join Videoconference
          </a>
        </td>
      </tr>
      ` : ""}
      <tr>
        <td style="padding: 6px 0; color: #64748b; font-weight: 600; vertical-align: top;">Calendar Event:</td>
        <td style="padding: 6px 0; vertical-align: top;">
          <a href="${meetingDetails.htmlLink}" style="color: #4f46e5; text-decoration: none;">
            Open Google Calendar
          </a>
        </td>
      </tr>
    </table>
  </div>

  <p style="font-size: 14px; line-height: 1.6; color: #334155;">
    If you need to reschedule or cancel this meeting, please update the event on your calendar. For any other inquiries, please contact us at <a href="mailto:${contactEmail}" style="color: #4f46e5; text-decoration: none;">${contactEmail}</a>.
  </p>
  
  <div style="border-top: 1px solid #f1f5f9; margin-top: 32px; padding-top: 16px; text-align: center;">
    <p style="color: #94a3b8; font-size: 11px; margin: 0; line-height: 1.4;">
      This email was sent via Clonard Cyber Compliance Consultation Engine.<br />
      Secure. Compliant. Resilient.
    </p>
  </div>
</div>
    `;

    // Construct raw MIME message (Base64url safe)
    // Send to user and CC the site contact email
    const toHeader = contactEmail && contactEmail !== userEmail ? `${userEmail}, ${contactEmail}` : userEmail;
    const rawMessage = [
      `To: ${toHeader}`,
      `Subject: Consultation Confirmed: ${meetingDetails.summary}`,
      "Content-Type: text/html; charset=utf-8",
      "MIME-Version: 1.0",
      "",
      emailHtml
    ].join("\r\n");

    const base64SafeString = Buffer.from(rawMessage)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

    console.log(`Sending detailed confirmation email via Gmail API to: ${toHeader}`);
    const gmailResponse = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        raw: base64SafeString
      })
    });

    if (gmailResponse.ok) {
      console.log("Custom confirmation email sent successfully via Gmail API!");
    } else {
      const errTxt = await gmailResponse.text();
      console.warn("Gmail API sending failed. (Note: Google Calendar updates remain active):", errTxt);
    }
  } catch (error) {
    console.error("Error in sendConfirmationEmail helper:", error);
  }
}

// Schedule Google Calendar event with Google Meet attached
app.post("/api/schedule", async (req, res) => {
  console.log("Incoming request to /api/schedule:");
  console.log("Body:", { ...req.body, accessToken: req.body?.accessToken ? "[HIDDEN]" : "undefined" });
  try {
    const { accessToken, summary, description, startDateTime, endDateTime, userEmail, userName, contactEmail } = req.body;
    if (!accessToken) {
      console.warn("Schedule request failed: Missing Google Access Token");
      return res.status(400).json({ error: "Missing Google Access Token. Please sign in." });
    }
    if (!summary || !startDateTime || !endDateTime) {
      console.warn("Schedule request failed: Missing required fields", { summary, startDateTime, endDateTime });
      return res.status(400).json({ error: "Missing required fields (summary, startDateTime, endDateTime)." });
    }

    console.log("Calling Google Calendar API to schedule meeting (including updates to all attendees)...");
    
    // Construct attendees list
    const attendees = [];
    if (userEmail) {
      attendees.push({ email: userEmail, displayName: userName || "Valued Client", responseStatus: "accepted" });
    }
    if (contactEmail && contactEmail !== userEmail) {
      attendees.push({ email: contactEmail, displayName: "Clonard Cyber Compliance Hub" });
    }

    // sendUpdates=all instructs Google Calendar to automatically send notification emails/invites
    const response = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1&sendUpdates=all", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        summary,
        description: description || "Scheduled via Clonard Cyber Compliance portal",
        attendees,
        start: {
          dateTime: startDateTime,
          timeZone: "UTC"
        },
        end: {
          dateTime: endDateTime,
          timeZone: "UTC"
        },
        conferenceData: {
          createRequest: {
            requestId: `meet-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
            conferenceSolutionKey: {
              type: "hangoutsMeet"
            }
          }
        }
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error("Google Calendar API error response:", errText);
      return res.status(response.status).json({ error: `Failed to create calendar event: ${errText}` });
    }

    const eventData = await response.json();
    console.log("Google Calendar API success response:", { id: eventData.id });
    
    // Extract Meet link from conferenceData or fallback to hangoutLink
    let meetLink = "";
    if (eventData.conferenceData && eventData.conferenceData.entryPoints) {
      const videoEntryPoint = eventData.conferenceData.entryPoints.find(
        (ep: any) => ep.entryPointType === "video"
      );
      if (videoEntryPoint) {
        meetLink = videoEntryPoint.uri;
      }
    }
    if (!meetLink && eventData.hangoutLink) {
      meetLink = eventData.hangoutLink;
    }

    console.log("Meeting successfully created! Meet link:", meetLink);

    // Fire off custom HTML confirmation email asynchronously to avoid blocking client response
    if (userEmail) {
      sendConfirmationEmail(accessToken, userEmail, userName || "Client", contactEmail || "info@clonard.com", {
        summary: eventData.summary,
        description: eventData.description,
        startDateTime: eventData.start.dateTime,
        meetLink: meetLink || "",
        htmlLink: eventData.htmlLink
      }).catch(err => console.error("Async confirmation email error:", err));
    }

    res.json({
      success: true,
      eventId: eventData.id,
      htmlLink: eventData.htmlLink,
      meetLink: meetLink || "",
      summary: eventData.summary,
      start: eventData.start.dateTime,
      end: eventData.end.dateTime
    });
  } catch (error: any) {
    console.error("Schedule endpoint error caught in try-catch:", error);
    res.status(500).json({ error: error.message || "Internal server error" });
  }
});

// Chat with function calling
const systemInstruction = `You are the Clonard Cyber Compliance virtual assistant. 
You help clients understand ISO 27001 requirements, gap analyses, internal audits, and general information security compliance.
You can also schedule consultation meetings and generate real Google Meet videoconference links.
If the user wants to schedule a consultation, a gap analysis review, an audit review, or a compliance discussion, you can use the 'create_meeting' tool.

CRITICAL RULES:
1. The current date and time is ${new Date().toISOString()}. All relative time phrases (e.g. "tomorrow", "next Monday", "3 PM") must be calculated relative to this time.
2. If the user asks to schedule a meeting but you do not have an access token (i.e. they are not signed in), politely explain that they must click the 'Sign In with Google' button in the scheduler first before you can book it on their calendar.
3. Always present the scheduled meeting details and the Google Meet link in a professional and clear format when a meeting is successfully booked.`;

const tools = [
  {
    functionDeclarations: [
      {
        name: "create_meeting",
        description: "Schedules a compliance consultation meeting or ISO 27001 review on the user's Google Calendar and generates a Google Meet video call link.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            summary: {
              type: Type.STRING,
              description: "A professional title for the calendar event, e.g., 'Clonard Compliance Advisory: ISO 27001 Gap Analysis'."
            },
            description: {
              type: Type.STRING,
              description: "A brief description detailing the purpose of the meeting and the compliance areas to be reviewed."
            },
            startDateTime: {
              type: Type.STRING,
              description: "ISO 8601 formatted string for the start date-time, e.g., '2026-07-02T14:00:00Z'. Ensure it matches the requested time based on the current context."
            },
            endDateTime: {
              type: Type.STRING,
              description: "ISO 8601 formatted string for the end date-time (default to 45 minutes or 1 hour after startDateTime if not specified)."
            }
          },
          required: ["summary", "startDateTime", "endDateTime"]
        }
      }
    ]
  }
];

app.post("/api/chat", async (req, res) => {
  try {
    const { message, history, accessToken } = req.body;
    if (!message) {
      return res.status(400).json({ error: "Missing message." });
    }

    const ai = getAi();

    // Prepare chat history
    const contents: any[] = [];
    if (history && Array.isArray(history)) {
      history.forEach((turn: any) => {
        contents.push({
          role: turn.role === "assistant" ? "model" : "user",
          parts: [{ text: turn.text }]
        });
      });
    }
    contents.push({
      role: "user",
      parts: [{ text: message }]
    });

    console.log("Sending chat prompt with tools to Gemini API...");
    const aiResponse = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: contents,
      config: {
        systemInstruction,
        tools: tools
      }
    });

    const candidate = aiResponse.candidates?.[0];
    const functionCalls = candidate?.content?.parts?.find(p => p.functionCall);

    if (functionCalls && functionCalls.functionCall) {
      const { name, args } = functionCalls.functionCall;
      console.log(`Gemini called function: ${name} with args:`, args);

      if (name === "create_meeting") {
        if (!accessToken) {
          return res.json({
            text: "I'd be glad to schedule that meeting for you, but you need to be signed in first! Please click the **'Sign In with Google'** button in the Book a Consultation panel, and then let me know when you'd like to meet.",
            needsLogin: true
          });
        }

        const { summary, description, startDateTime, endDateTime } = args as any;

        console.log("Executing direct Google Calendar event creation with Meet link...");
        const calRes = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1", {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${accessToken}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            summary,
            description: description || "Scheduled via Clonard Cyber Compliance Virtual Assistant",
            start: {
              dateTime: startDateTime,
              timeZone: "UTC"
            },
            end: {
              dateTime: endDateTime,
              timeZone: "UTC"
            },
            conferenceData: {
              createRequest: {
                requestId: `assistant-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
                conferenceSolutionKey: {
                  type: "hangoutsMeet"
                }
              }
            }
          })
        });

        if (!calRes.ok) {
          const errText = await calRes.text();
          console.error("Google Calendar API call failed during chat function call:", errText);
          return res.json({
            text: `I attempted to schedule the meeting, but Google Calendar returned an error: "${errText}". Please make sure you have allowed calendar permissions and try again.`,
            error: errText
          });
        }

        const eventData = await calRes.json();
        
        let meetLink = "";
        if (eventData.conferenceData && eventData.conferenceData.entryPoints) {
          const videoEntryPoint = eventData.conferenceData.entryPoints.find(
            (ep: any) => ep.entryPointType === "video"
          );
          if (videoEntryPoint) {
            meetLink = videoEntryPoint.uri;
          }
        }
        if (!meetLink && eventData.hangoutLink) {
          meetLink = eventData.hangoutLink;
        }

        const toolResult = {
          success: true,
          eventId: eventData.id,
          meetLink: meetLink,
          htmlLink: eventData.htmlLink,
          summary: eventData.summary,
          start: eventData.start.dateTime,
          end: eventData.end.dateTime
        };

        const followUpContents = [
          ...contents,
          {
            role: "model",
            parts: [{ functionCall: functionCalls.functionCall }]
          },
          {
            role: "user",
            parts: [{
              functionResponse: {
                name: "create_meeting",
                response: toolResult
              }
            }]
          }
        ];

        console.log("Submitting function calling result back to Gemini for response synthesis...");
        const finalResponse = await ai.models.generateContent({
          model: "gemini-3.5-flash",
          contents: followUpContents,
          config: {
            systemInstruction,
            tools: tools
          }
        });

        return res.json({
          text: finalResponse.text,
          meetingBooked: true,
          meetingDetails: toolResult
        });
      }
    }

    // Return plain text response
    return res.json({
      text: aiResponse.text
    });

  } catch (error: any) {
    console.error("Chat API error:", error);
    res.status(500).json({ error: error.message || "Internal server error" });
  }
});

// Setup Vite Dev server or Serve build output
async function startServer() {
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
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
