Editor for EFIGenie.</br>

if Chromium/chrome can't connect to webserial, you may need to run the below command to connect chromium to usb\
```sudo snap connect chromium:raw-usb```

## Editable programs

See [Writing and compiling .efig programs](docs/efig.md) for the editor and
command line workflows.

## Firmware flashing and CAN connections

**Tools → Flash Firmware** opens ECU-Flasher-GUI on GitHub Pages for GitHub
Actions builds, or WiCAN at `http://192.168.80.1/` for local builds.

For E78, select SLCAN (Web Serial) or CANable (Candlelight) before connecting
or burning a configuration. The editor remembers the selected adapter.
Web Serial and WebUSB require a supported browser and a secure context.

On Linux, the Candlelight adapter may need the included udev rule so WebUSB
can access its interface. Install it with:

```sh
sudo install -m 644 linux/60-ecu-flasher-canable.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules
```

Unplug and reconnect the CAN adapter after installing the rule.
