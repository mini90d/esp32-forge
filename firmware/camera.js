export const cameraBase = String.raw`
#include <Arduino.h>
#include <esp_camera.h>

bool startCamera() {
  // AI Thinker ESP32-CAM pinout.
  camera_config_t cam = {};
  cam.pin_pwdn = 32; cam.pin_reset = -1; cam.pin_xclk = 0;
  cam.pin_sccb_sda = 26; cam.pin_sccb_scl = 27;
  cam.pin_d0 = 5; cam.pin_d1 = 18; cam.pin_d2 = 19; cam.pin_d3 = 21;
  cam.pin_d4 = 36; cam.pin_d5 = 39; cam.pin_d6 = 34; cam.pin_d7 = 35;
  cam.pin_vsync = 25; cam.pin_href = 23; cam.pin_pclk = 22;
  cam.xclk_freq_hz = 20000000;
  cam.ledc_timer = LEDC_TIMER_0; cam.ledc_channel = LEDC_CHANNEL_0;
  cam.pixel_format = PIXFORMAT_JPEG;
  cam.frame_size = psramFound() ? FRAMESIZE_VGA : FRAMESIZE_QVGA;
  cam.jpeg_quality = 12;
  cam.fb_count = 1;
  cam.fb_location = psramFound() ? CAMERA_FB_IN_PSRAM : CAMERA_FB_IN_DRAM;
  cam.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  const auto result = esp_camera_init(&cam);
  if (result != ESP_OK) Serial.printf("Camera initialization failed (0x%x)\n", result);
  return result == ESP_OK;
}
`;

export const cameraSerial = String.raw`
bool ready;
void setup() { Serial.begin(115200); ready = startCamera(); }
void loop() {
  if (ready) {
    camera_fb_t *frame = esp_camera_fb_get();
    if (frame) {
      Serial.printf("Captured JPEG: %u x %u, %u bytes\n", unsigned(frame->width), unsigned(frame->height), unsigned(frame->len));
      esp_camera_fb_return(frame);
    } else Serial.println("Capture failed");
  }
  delay(2000);
}
`;

export const cameraWeb = String.raw`
#include <WiFi.h>
#include <WebServer.h>

// Change the password before using this example around other people.
const char *ssid = "ESP32-Forge-Camera";
const char *password = "forge-camera";
WebServer server(80);
bool ready;

void snapshot() {
  camera_fb_t *frame = esp_camera_fb_get();
  if (!frame) { server.send(503, "text/plain", "Capture failed"); return; }
  server.sendHeader("Cache-Control", "no-store");
  server.send_P(200, "image/jpeg", reinterpret_cast<const char *>(frame->buf), frame->len);
  esp_camera_fb_return(frame);
}

void setup() {
  Serial.begin(115200);
  if (!startCamera()) return;
  WiFi.mode(WIFI_AP);
  if (!WiFi.softAP(ssid, password)) { Serial.println("Could not start camera Wi-Fi"); return; }
  server.on("/", []() {
    server.send(200, "text/html", "<meta name=viewport content='width=device-width,initial-scale=1'><h1>ESP32 Forge Camera</h1><p>Refresh for a new photo.</p><img src='/snapshot.jpg' style='max-width:100%'>");
  });
  server.on("/snapshot.jpg", snapshot);
  server.begin();
  ready = true;
  Serial.print("Join the camera Wi-Fi and open http://");
  Serial.println(WiFi.softAPIP());
}
void loop() { if (ready) server.handleClient(); delay(2); }
`;
