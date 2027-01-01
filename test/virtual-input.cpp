// Only for virtual-bars.sh. Inject pointer and keyboard events into the
// private KWin session so the window manager performs the actual hit test.
#include <KWayland/Client/registry.h>
#include <KWayland/Client/fakeinput.h>
#include <wayland-client.h>
#include <QCoreApplication>
#include <QDir>
#include <QPointF>
#include <QThread>
using namespace KWayland::Client;

int main(int argc, char** argv) {
    QCoreApplication app(argc,argv);
    auto home = QDir::homePath();
    if (!home.startsWith(QDir::currentPath() + "/out/desktop-")
        || QCoreApplication::applicationDirPath() != home
        || qEnvironmentVariable("XDG_RUNTIME_DIR") != home + "/run"
        || qgetenv("DISPLAY") != ":173" || qgetenv("WAYLAND_DISPLAY") != "wayland-0") return 1;
    auto display = wl_display_connect("wayland-0");
    if (!display) return 2;
    Registry registry;
    registry.create(display);
    registry.setup();
    wl_display_roundtrip(display);
    auto iface = registry.interface(Registry::Interface::FakeInput);
    auto input = registry.createFakeInput(iface.name,iface.version);
    if (!input || !input->isValid()) return 3;
    input->authenticate("EverMeet Offline UI","Private virtual window test");
    wl_display_roundtrip(display);
    for (int i = 1; i < argc; i++) {
        QString action(argv[i]);
        if (action == "down") input->requestPointerButtonPress(Qt::LeftButton);
        else if (action == "up") input->requestPointerButtonRelease(Qt::LeftButton);
        else if (++i == argc) return 4;
        else if (action == "key" || action == "ctrl") {
            auto key = atoi(argv[i]);
            if (action == "ctrl") input->requestKeyboardKeyPress(29);
            input->requestKeyboardKeyPress(key);
            input->requestKeyboardKeyRelease(key);
            if (action == "ctrl") input->requestKeyboardKeyRelease(29);
        } else input->requestPointerMoveAbsolute(QPointF(action.toInt(),atoi(argv[i])));
        wl_display_roundtrip(display);
        QThread::msleep(45);
    }
    delete input;
}
