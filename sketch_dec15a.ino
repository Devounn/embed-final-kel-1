// --- BLYNK CONFIGURATION ---
// Get these from your Blynk.Cloud Template -> Device Info
#define BLYNK_TEMPLATE_ID "."
#define BLYNK_TEMPLATE_NAME "."
#define BLYNK_AUTH_TOKEN "."
#define BLYNK_PRINT Serial

#include <WiFi.h>
#include <BlynkSimpleEsp32.h>

// Wi-Fi Credentials
char ssid[] = ".";
char pass[] = ".";

// Pin Definitions
const int PIN_LDR    = 34;
const int PIN_PIR    = 25;
const int PIN_RELAY  = 18;

const int RELAY_ON   = LOW;
const int RELAY_OFF  = HIGH;

int lightThreshold = 40; // Adjustable remotely via Blynk V4

const float BULB_WATTAGE = 9.0;
unsigned long totalOffDurationMs = 0;
unsigned long lastStateChangeMs = 0;

// Latest sensor state (shared with Blynk telemetry timer)
int pirState = LOW;
int ldrRaw = 0;
int ambientLight = 0;
bool lampState = false;
float kwhSaved = 0.0;

BlynkTimer timer;

// Sync remote threshold when ESP32 connects to Blynk
BLYNK_CONNECTED() {
  Blynk.syncVirtual(V4);
}

// Allow updating light threshold from Blynk App or Web App API (V4)
BLYNK_WRITE(V4) {
  lightThreshold = constrain(param.asInt(), 0, 100);
  Serial.print(F("Threshold updated via Blynk -> "));
  Serial.print(lightThreshold);
  Serial.println(F("%"));
}

void checkConnectivity() {
  Serial.println(F("\n--- COMPONENT CONNECTIVITY CHECK ---"));

  int ldrTest = analogRead(PIN_LDR);
  Serial.print(F("[1/3] LDR (D34) Raw ADC: "));
  Serial.print(ldrTest);
  if (ldrTest == 0 || ldrTest == 4095) {
    Serial.println(F(" -> WARNING: Floating or shorted pin! Check VCC/GND/Signal wiring."));
  } else {
    Serial.println(F(" -> OK (Valid analog reading)"));
  }

  int pirTest = digitalRead(PIN_PIR);
  Serial.print(F("[2/3] PIR (D25) State: "));
  Serial.print(pirTest ? F("HIGH") : F("LOW"));
  Serial.println(F(" -> OK (HW-416A takes ~30s after power-on to stabilize)"));

  Serial.println(F("[3/3] Relay (D18): Toggling ON for 500ms... Listen for a physical click."));
  digitalWrite(PIN_RELAY, RELAY_ON);
  delay(500);
  digitalWrite(PIN_RELAY, RELAY_OFF);
  Serial.println(F("[3/3] Relay (D18): Toggled OFF."));

  Serial.println(F("--- CHECK COMPLETE ---\n"));
}

void readSensorsAndControl() {
  // 1. Read Sensors
  pirState = digitalRead(PIN_PIR);
  ldrRaw = analogRead(PIN_LDR);

  // Map analog values to percentage (0 - 100%)
  // Note: If covering the LDR makes Light % go UP instead of DOWN, swap 4095 and 0 below
  ambientLight = map(ldrRaw, 4095, 0, 0, 100);
  ambientLight = constrain(ambientLight, 0, 100);

  // 2. Control Logic: Lamp turns ON only if occupied AND ambient light is below threshold
  lampState = (pirState == HIGH && ambientLight < lightThreshold);

  // Actuate Relay
  digitalWrite(PIN_RELAY, lampState ? RELAY_ON : RELAY_OFF);

  // 3. Energy Savings Tracking
  unsigned long now = millis();
  if (!lampState) {
    totalOffDurationMs += (now - lastStateChangeMs);
  }
  lastStateChangeMs = now;

  float hoursSaved = (float)totalOffDurationMs / 3600000.0;
  kwhSaved = (BULB_WATTAGE * hoursSaved) / 1000.0;

  // 4. Print Telemetry to Serial Monitor
  Serial.print(F("PIR: "));
  Serial.print(pirState ? F("OCCUPIED") : F("EMPTY"));
  Serial.print(F(" | Light: "));
  Serial.print(ambientLight);
  Serial.print(F("% (Raw: "));
  Serial.print(ldrRaw);
  Serial.print(F(") | Thresh: "));
  Serial.print(lightThreshold);
  Serial.print(F("% | Relay: "));
  Serial.print(lampState ? F("ON") : F("OFF"));
  Serial.print(F(" | Saved: "));
  Serial.print(kwhSaved, 5);
  Serial.println(F(" kWh"));
}

void sendTelemetryToBlynk() {
  if (!Blynk.connected()) {
    return;
  }
  Blynk.virtualWrite(V0, pirState ? 1 : 0);
  Blynk.virtualWrite(V1, ambientLight);
  Blynk.virtualWrite(V2, lampState ? 1 : 0);
  Blynk.virtualWrite(V3, kwhSaved);
  Blynk.virtualWrite(V4, lightThreshold);
  Blynk.virtualWrite(V5, ldrRaw);
}

void setup() {
  Serial.begin(115200);
  delay(500);

  pinMode(PIN_PIR, INPUT);
  pinMode(PIN_LDR, INPUT);
  digitalWrite(PIN_RELAY, RELAY_OFF); // Set OFF before enabling output
  pinMode(PIN_RELAY, OUTPUT);

  Serial.println(F("Smart Harvesting System Initializing..."));
  checkConnectivity();

  Blynk.begin(BLYNK_AUTH_TOKEN, ssid, pass);

  lastStateChangeMs = millis();

  // Read sensors locally every 250ms, push to Blynk Cloud every 1s
  timer.setInterval(250L, readSensorsAndControl);
  timer.setInterval(1000L, sendTelemetryToBlynk);
}

void loop() {
  // Re-run connectivity check anytime by typing 'c' in Serial Monitor
  if (Serial.available() > 0) {
    char cmd = Serial.read();
    if (cmd == 'c' || cmd == 'C') {
      checkConnectivity();
    }
  }

  Blynk.run();
  timer.run();
}
