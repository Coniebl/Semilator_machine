/*
 * Semilator Machine - Arduino Uno Controller (2-Trough System)
 *
 * Hardware Setup:
 * - MCU: Arduino Uno (connected to Raspberry Pi 5 via USB Serial @ 115200 baud)
 * - Power Rail 1 (Buck Converter 1, 5V, Common GND with Arduino):
 *     - TCA9548A I2C Multiplexer (SDA -> A4, SCL -> A5, Addr 0x70: A0/A1/A2 -> GND)
 *       - Channel 0 (SD0/SC0): VL53L0X ToF Sensor 1 (Trough 1)
 *       - Channel 1 (SD1/SC1): VL53L0X ToF Sensor 2 (Trough 2)
 *     - 2x 5mm Submerged IR Break-Beam Sensors:
 *       - Trough 1 Receiver Signal -> D2 (Hardware INT0, INPUT_PULLUP)
 *       - Trough 2 Receiver Signal -> D3 (Hardware INT1, INPUT_PULLUP)
 * - Power Rail 2 (Buck Converter 2, 5V-6V Isolated Power, Common GND with Arduino):
 *     - Servo 1 (Trough 1 Trapdoor Gate) -> Signal D9
 *     - Servo 2 (Trough 2 Trapdoor Gate) -> Signal D10
 *
 * Trapdoor Logic:
 * - CLOSED (Angle 0°): Trapdoor flush with slide floor -> fish continues to Buyer container.
 * - OPEN (Angle 90°): Trapdoor drops open -> fish falls into Seller return container.
 *
 * Serial Protocol (115200 baud, newline-terminated):
 * Commands received from Pi 5:
 *   - START <target>          : Begin count, close trapdoors to Buyer
 *   - STOP                    : Stop count, immediately open all trapdoors to Seller
 *   - GATE <1|2|ALL> <0|1>    : 0 = CLOSE (Buyer), 1 = OPEN (Seller Return)
 *   - SENSORS                 : Live diagnostic snapshot of TCA, IR, ToF, and Gates
 *   - CALIBRATE               : Re-measure empty-trough ToF baselines
 *   - PING                    : Replies with PONG
 *   - STATUS                  : Replies with current gate & baseline status
 *
 * Events & Responses sent to Pi 5:
 *   - IR <trough_id>
 *   - TOF <trough_id> <distance_mm>
 *   - SENSORS TCA:<0|1> IR1:<0|1> IR2:<0|1> TOF1_OK:<0|1> TOF1_MM:<mm> TOF1_BASE:<mm> TOF2_OK:<0|1> TOF2_MM:<mm> TOF2_BASE:<mm> G1:<0|1> G2:<0|1> COUNTING:<0|1>
 *   - CALIBRATED B1:<mm> B2:<mm>
 *   - ACK GATE <1|2|ALL> <0|1>
 *   - READY
 *   - PONG
 */

#include <Wire.h>
#include <Adafruit_VL53L0X.h>
#include <string.h>
#include <stdlib.h>

// --- Configuration Constants ---
#define NUM_TROUGHS 2
#define TCA_ADDR    0x70  // Default I2C address for TCA9548A multiplexer

// Pin assignments (2 troughs)
#define PIN_IR_1    2     // Hardware INT0
#define PIN_IR_2    3     // Hardware INT1

#define PIN_SERVO_1 9
#define PIN_SERVO_2 10

// Servo Angles: Avoid 0°/180° hard mechanical end-stops to prevent buzzing/jitter
#define SERVO_CLOSED_ANGLE 15   // Bridge intact: Fish slides into BUYER's container
#define SERVO_OPEN_ANGLE   105  // Trapdoor open: Fish falls into SELLER's return container

// ToF Detection & Auto-Calibration Settings
#define TOF_DEFAULT_BASELINE_MM  120  // Fallback empty trough distance if calibration fails
#define TOF_TRIGGER_DELTA_MM      15  // Drop of 15mm or more indicates a fingerling
#define TOF_HYSTERESIS_MM          5  // Distance must rise 5mm above trigger to reset
#define TOF_CALIBRATION_SAMPLES   10  // Samples averaged per sensor on startup / CALIBRATE

// Timings (ms)
#define IR_DEBOUNCE_MS       60
#define TOF_POLL_INTERVAL_MS 10

// Non-blocking Serial line buffer
#define SERIAL_BUF_SIZE 32

// --- Global Objects & Variables ---
// Single shared Adafruit_VL53L0X instance: both sensors share I2C address 0x29
// behind the TCA9548A multiplexer, saving ~600 bytes of SRAM on Arduino Uno.
Adafruit_VL53L0X lox;
// Note: Servos on D9 (OC1A) and D10 (OC1B) are driven directly by 16-bit Hardware
// Timer1 Fast PWM (50Hz) instead of Servo.h, eliminating I2C/ISR jitter completely.

bool isCounting = false;
int targetCount = 0;

// Gate States (false = CLOSED/Buyer, true = OPEN/Seller Return)
bool gateOpen[NUM_TROUGHS] = { true, true };  // Default all OPEN to return before session starts

// Interrupt-driven IR state (shared between ISR and loop)
volatile unsigned long lastIrTriggerTime[NUM_TROUGHS] = { 0, 0 };
volatile uint8_t irPendingCount[NUM_TROUGHS] = { 0, 0 };

// ToF detection, baseline, live distance, and alternating poll state
bool tcaDetected = false;
bool tofDetected[NUM_TROUGHS] = { false, false };
uint16_t tofBaselineMm[NUM_TROUGHS] = { TOF_DEFAULT_BASELINE_MM, TOF_DEFAULT_BASELINE_MM };
int16_t lastTofDistMm[NUM_TROUGHS] = { -1, -1 };  // -1 = no valid reading
bool tofHasFish[NUM_TROUGHS] = { false, false };
unsigned long lastTofPollTime = 0;
uint8_t tofNextChannel = 0;

// Serial input buffer
char serialBuf[SERIAL_BUF_SIZE];
uint8_t serialBufLen = 0;

// --- IR Hardware Interrupt Handlers ---
void handleIrInterrupt(uint8_t idx) {
  unsigned long now = millis();
  if (now - lastIrTriggerTime[idx] > IR_DEBOUNCE_MS) {
    lastIrTriggerTime[idx] = now;
    if (irPendingCount[idx] < 255) {
      irPendingCount[idx]++;
    }
  }
}

void onIr1Fall() {
  handleIrInterrupt(0);
}

void onIr2Fall() {
  handleIrInterrupt(1);
}

// --- Helper: Check TCA9548A Presence ---
bool probeTca9548a() {
  Wire.beginTransmission(TCA_ADDR);
  return (Wire.endTransmission() == 0);
}

// --- Helper: Select TCA9548A Multiplexer Channel ---
bool tcaSelect(uint8_t channel) {
  if (channel > 7) return false;
  Wire.beginTransmission(TCA_ADDR);
  Wire.write(1 << channel);
  return (Wire.endTransmission() == 0);
}

// --- Hardware Timer1 50Hz Servo PWM (D9 = OC1A, D10 = OC1B) ---
// Immune to Wire/I2C and IR interrupts (zero jitter!)
uint16_t angleToTimer1Ticks(int angle) {
  if (angle < 0) angle = 0;
  if (angle > 180) angle = 180;
  // Standard servo pulse: 544us (0 deg) to 2400us (180 deg)
  // Timer1 prescaler = 8 @ 16MHz => 2 ticks per microsecond (0.5us resolution)
  uint16_t pulseUs = (uint16_t)(544UL + ((unsigned long)angle * (2400UL - 544UL)) / 180UL);
  return pulseUs * 2;
}

void initHardwareServoPwm() {
  pinMode(PIN_SERVO_1, OUTPUT);  // D9  (OC1A)
  pinMode(PIN_SERVO_2, OUTPUT);  // D10 (OC1B)

  noInterrupts();
  TCCR1A = 0;
  TCCR1B = 0;
  TCNT1  = 0;

  // TOP = 39999 => 40,000 ticks @ 2MHz = 20,000us (50Hz)
  ICR1 = 39999;

  // Set safe initial positions (OPEN = Return to Seller) before enabling outputs
  uint16_t openTicks = angleToTimer1Ticks(SERVO_OPEN_ANGLE);
  OCR1A = openTicks;
  OCR1B = openTicks;

  // Fast PWM Mode 14 (WGM13:0 = 1110), Non-inverting on OC1A & OC1B, Prescaler = 8 (CS11)
  TCCR1A = (1 << COM1A1) | (1 << COM1B1) | (1 << WGM11);
  TCCR1B = (1 << WGM13)  | (1 << WGM12)  | (1 << CS11);
  interrupts();
}

// --- Helper: Set Gate State ---
void setGate(int troughIndex, bool openState) {
  if (troughIndex < 0 || troughIndex >= NUM_TROUGHS) return;
  gateOpen[troughIndex] = openState;
  int angle = openState ? SERVO_OPEN_ANGLE : SERVO_CLOSED_ANGLE;
  uint16_t ticks = angleToTimer1Ticks(angle);
  if (troughIndex == 0) {
    OCR1A = ticks;
  } else if (troughIndex == 1) {
    OCR1B = ticks;
  }
}

void openAllGates() {
  for (int i = 0; i < NUM_TROUGHS; i++) {
    setGate(i, true);  // All OPEN = all drop to seller return
  }
}

void closeAllGates() {
  for (int i = 0; i < NUM_TROUGHS; i++) {
    setGate(i, false);  // All CLOSED = bridge intact to buyer
  }
}

// --- Helper: Read Single ToF Sensor Distance ---
int16_t readTofDistanceMm(uint8_t idx) {
  if (idx >= NUM_TROUGHS || !tcaDetected || !tofDetected[idx]) {
    return -1;
  }
  if (!tcaSelect(idx)) {
    return -1;
  }
  VL53L0X_RangingMeasurementData_t measure;
  lox.rangingTest(&measure, false);
  if (measure.RangeStatus != 4 && measure.RangeMilliMeter > 5 && measure.RangeMilliMeter < 2000) {
    lastTofDistMm[idx] = (int16_t)measure.RangeMilliMeter;
    return lastTofDistMm[idx];
  }
  return -1;
}

// --- Helper: Initialize ToF Sensors via TCA9548A ---
void initTofSensors() {
  tcaDetected = probeTca9548a();
  if (!tcaDetected) {
    tofDetected[0] = false;
    tofDetected[1] = false;
    lastTofDistMm[0] = -1;
    lastTofDistMm[1] = -1;
    Serial.println(F("WARN: TCA9548A not detected at 0x70"));
    return;
  }

  for (uint8_t i = 0; i < NUM_TROUGHS; i++) {
    tcaSelect(i);
    if (lox.begin()) {
      tofDetected[i] = true;
    } else {
      tofDetected[i] = false;
      lastTofDistMm[i] = -1;
      Serial.print(F("WARN: ToF "));
      Serial.print(i + 1);
      Serial.print(F(" not detected on TCA channel "));
      Serial.println(i);
    }
  }
}

// --- Helper: Auto-Calibrate Empty-Trough ToF Baselines ---
void calibrateTofBaselines() {
  // Re-probe TCA/ToF if not detected yet (e.g. plugged in after boot)
  if (!tcaDetected || (!tofDetected[0] && !tofDetected[1])) {
    initTofSensors();
  }

  for (uint8_t i = 0; i < NUM_TROUGHS; i++) {
    tofHasFish[i] = false;
    if (!tcaDetected || !tofDetected[i]) {
      tofBaselineMm[i] = TOF_DEFAULT_BASELINE_MM;
      continue;
    }

    tcaSelect(i);
    uint32_t sum = 0;
    uint8_t validSamples = 0;

    for (uint8_t s = 0; s < TOF_CALIBRATION_SAMPLES; s++) {
      VL53L0X_RangingMeasurementData_t measure;
      lox.rangingTest(&measure, false);
      if (measure.RangeStatus != 4 && measure.RangeMilliMeter > 20 && measure.RangeMilliMeter < 800) {
        sum += measure.RangeMilliMeter;
        validSamples++;
        lastTofDistMm[i] = (int16_t)measure.RangeMilliMeter;
      }
      delay(10);
    }

    if (validSamples > 0) {
      tofBaselineMm[i] = (uint16_t)(sum / validSamples);
    } else {
      tofBaselineMm[i] = TOF_DEFAULT_BASELINE_MM;
    }
  }

  Serial.print(F("CALIBRATED B1:"));
  Serial.print(tofBaselineMm[0]);
  Serial.print(F(" B2:"));
  Serial.println(tofBaselineMm[1]);
}

// --- Helper: Send Full Live Sensor Diagnostics ---
void sendSensorSnapshot() {
  // Refresh live ToF distances on demand
  int16_t d1 = readTofDistanceMm(0);
  int16_t d2 = readTofDistanceMm(1);

  // INPUT_PULLUP: LOW means IR beam is broken/blocked (1), HIGH means beam clear (0)
  uint8_t ir1Blocked = (digitalRead(PIN_IR_1) == LOW) ? 1 : 0;
  uint8_t ir2Blocked = (digitalRead(PIN_IR_2) == LOW) ? 1 : 0;

  Serial.print(F("SENSORS TCA:"));
  Serial.print(tcaDetected ? 1 : 0);
  Serial.print(F(" IR1:"));
  Serial.print(ir1Blocked);
  Serial.print(F(" IR2:"));
  Serial.print(ir2Blocked);
  Serial.print(F(" TOF1_OK:"));
  Serial.print(tofDetected[0] ? 1 : 0);
  Serial.print(F(" TOF1_MM:"));
  Serial.print(d1);
  Serial.print(F(" TOF1_BASE:"));
  Serial.print(tofBaselineMm[0]);
  Serial.print(F(" TOF2_OK:"));
  Serial.print(tofDetected[1] ? 1 : 0);
  Serial.print(F(" TOF2_MM:"));
  Serial.print(d2);
  Serial.print(F(" TOF2_BASE:"));
  Serial.print(tofBaselineMm[1]);
  Serial.print(F(" G1:"));
  Serial.print(gateOpen[0] ? 1 : 0);
  Serial.print(F(" G2:"));
  Serial.print(gateOpen[1] ? 1 : 0);
  Serial.print(F(" COUNTING:"));
  Serial.println(isCounting ? 1 : 0);
}

// --- Setup ---
void setup() {
  Serial.begin(115200);
  Wire.begin();
  Wire.setClock(400000);  // 400kHz Fast I2C

  // Setup IR Pins with internal pull-up & hardware falling-edge interrupts
  pinMode(PIN_IR_1, INPUT_PULLUP);
  pinMode(PIN_IR_2, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_IR_1), onIr1Fall, FALLING);
  attachInterrupt(digitalPinToInterrupt(PIN_IR_2), onIr2Fall, FALLING);

  // Setup Servos using pure Hardware Timer1 PWM (D9=OC1A, D10=OC1B)
  initHardwareServoPwm();

  // Initialize all gates to OPEN (safety: default return to seller)
  openAllGates();

  // Initialize ToF sensors via TCA9548A (Channels 0 & 1)
  initTofSensors();

  // Auto-calibrate empty-trough baseline distances
  calibrateTofBaselines();

  Serial.println(F("READY"));
}

// --- Process Incoming Serial Commands (Non-Blocking Fixed Buffer) ---
void processSerialCommand(char *cmd) {
  // Trim leading whitespace
  while (*cmd == ' ' || *cmd == '\t') cmd++;

  // Trim trailing whitespace
  size_t len = strlen(cmd);
  while (len > 0 && (cmd[len - 1] == ' ' || cmd[len - 1] == '\t' || cmd[len - 1] == '\r')) {
    cmd[--len] = '\0';
  }
  if (len == 0) return;

  if (strncmp(cmd, "START", 5) == 0) {
    targetCount = (len > 6 && cmd[5] == ' ') ? atoi(cmd + 6) : 0;
    // Clear any stale pending IR counts before starting a fresh session
    noInterrupts();
    irPendingCount[0] = 0;
    irPendingCount[1] = 0;
    interrupts();
    tofHasFish[0] = false;
    tofHasFish[1] = false;

    isCounting = true;
    closeAllGates();  // Start counting: allow fish to flow to Buyer
    Serial.print(F("STARTED "));
    Serial.println(targetCount);
  }
  else if (strcmp(cmd, "STOP") == 0) {
    isCounting = false;
    openAllGates();  // Stop counting: divert all remaining fish back to Seller
    Serial.println(F("STOPPED"));
  }
  else if (strncmp(cmd, "GATE ", 5) == 0) {
    // Syntax: GATE <1|2|ALL> <0=CLOSE(Buyer)|1=OPEN(Seller)>
    char *p1 = cmd + 5;
    char *p2 = strchr(p1, ' ');
    if (p2 != NULL) {
      int state = atoi(p2 + 1);
      if (strncmp(p1, "ALL", 3) == 0) {
        if (state == 1) {
          openAllGates();
        } else {
          closeAllGates();
        }
        Serial.print(F("ACK GATE ALL "));
        Serial.println(state == 1 ? 1 : 0);
      } else {
        int trough = atoi(p1) - 1;
        if (trough >= 0 && trough < NUM_TROUGHS) {
          setGate(trough, state == 1);
          Serial.print(F("ACK GATE "));
          Serial.print(trough + 1);
          Serial.print(F(" "));
          Serial.println(state == 1 ? 1 : 0);
        }
      }
    }
  }
  else if (strcmp(cmd, "SENSORS") == 0) {
    sendSensorSnapshot();
  }
  else if (strcmp(cmd, "CALIBRATE") == 0) {
    calibrateTofBaselines();
  }
  else if (strcmp(cmd, "PING") == 0) {
    Serial.println(F("PONG"));
  }
  else if (strcmp(cmd, "STATUS") == 0) {
    Serial.print(F("STATUS isCounting:"));
    Serial.print(isCounting ? "1" : "0");
    Serial.print(F(" G1:"));
    Serial.print(gateOpen[0] ? "1" : "0");
    Serial.print(F(" G2:"));
    Serial.print(gateOpen[1] ? "1" : "0");
    Serial.print(F(" B1:"));
    Serial.print(tofBaselineMm[0]);
    Serial.print(F(" B2:"));
    Serial.println(tofBaselineMm[1]);
  }
}

void pollSerial() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      serialBuf[serialBufLen] = '\0';
      processSerialCommand(serialBuf);
      serialBufLen = 0;
    } else if (serialBufLen < SERIAL_BUF_SIZE - 1) {
      serialBuf[serialBufLen++] = c;
    }
  }
}

// --- Drain Interrupt-Captured IR Events ---
void drainIrEvents() {
  // Fast check without disabling interrupts so Servo.h Timer1 PWM stays rock-solid
  if (irPendingCount[0] == 0 && irPendingCount[1] == 0) return;

  uint8_t counts[NUM_TROUGHS];

  noInterrupts();
  for (uint8_t i = 0; i < NUM_TROUGHS; i++) {
    counts[i] = irPendingCount[i];
    irPendingCount[i] = 0;
  }
  interrupts();

  for (uint8_t i = 0; i < NUM_TROUGHS; i++) {
    while (counts[i] > 0) {
      Serial.print(F("IR "));
      Serial.println(i + 1);
      counts[i]--;
    }
  }
}

// --- Poll ToF Sensors via TCA9548A (Alternating Trough 1 & Trough 2) ---
void pollNextTofSensor() {
  unsigned long now = millis();
  if (now - lastTofPollTime < TOF_POLL_INTERVAL_MS) return;
  lastTofPollTime = now;

  uint8_t i = tofNextChannel;
  tofNextChannel = (tofNextChannel + 1) % NUM_TROUGHS;

  if (!tcaDetected || !tofDetected[i]) return;

  tcaSelect(i);
  VL53L0X_RangingMeasurementData_t measure;
  lox.rangingTest(&measure, false);

  if (measure.RangeStatus != 4) {
    uint16_t dist = measure.RangeMilliMeter;
    if (dist > 10 && dist < 800) {
      lastTofDistMm[i] = (int16_t)dist;
      uint16_t triggerDist = (tofBaselineMm[i] > TOF_TRIGGER_DELTA_MM)
                                 ? (tofBaselineMm[i] - TOF_TRIGGER_DELTA_MM)
                                 : 10;
      uint16_t clearDist = triggerDist + TOF_HYSTERESIS_MM;

      if (dist < triggerDist) {
        if (!tofHasFish[i]) {
          tofHasFish[i] = true;
          Serial.print(F("TOF "));
          Serial.print(i + 1);
          Serial.print(F(" "));
          Serial.println(dist);
        }
      } else if (dist >= clearDist) {
        tofHasFish[i] = false;
      }
    }
  }
}

// --- Main Loop ---
void loop() {
  pollSerial();
  drainIrEvents();
  pollNextTofSensor();
}
