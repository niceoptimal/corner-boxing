# Install Corner as a real iPhone app (free, no App Store)

Corner's iPhone app is built automatically on GitHub every time the code changes. The
latest build is always here:

**https://github.com/niceoptimal/corner-boxing/releases/download/ios-latest/Corner.ipa**

The file is unsigned. You sign it with your own **free Apple ID** while installing.
With a free Apple ID:

- each install lasts **7 days**, then has to be refreshed (SideStore does this for you),
- you can have **3** of these apps at once (SideStore itself counts as one),
- you can register at most **10 different apps per week**.

The web version keeps working alongside the app.

---

> **December 2026:** LocalDevVPN, which SideStore needs, was removed from the App Store
> (https://github.com/jkcoxson/LocalDevVPN). If you don't already have it, use
> **Option B (Sideloadly)** below.

## Option A: SideStore (refreshes on the phone, needs LocalDevVPN)

You need the PC once, for setup. Steps follow the official SideStore docs:
https://docs.sidestore.io/docs/installation/prerequisites and
https://docs.sidestore.io/docs/installation/install

### 1. On the PC (Windows 10/11, 64-bit)

1. Install **iTunes from Apple's website** (not the Microsoft Store version):
   https://www.apple.com/itunes/download/win64
2. Install **iloader**:
   https://github.com/nab138/iloader/releases/latest/download/iloader-windows-x64.msi

### 2. On the iPhone

3. Install **LocalDevVPN** from the App Store:
   https://apps.apple.com/app/localdevvpn/id6755608044
   Open it, tap **Connect**, and allow the VPN configuration. It only talks to your own
   phone. It has to be on whenever SideStore installs or refreshes something.

### 3. Install SideStore

4. Plug the iPhone into the PC with a cable. Tap **Trust** on the phone and enter your
   passcode.
5. Open **iloader**, sign in with your Apple ID, select your iPhone and click
   **Install SideStore (Stable)**.
6. On the iPhone: **Settings > General > VPN & Device Management**, tap your Apple ID
   under *Developer App*, then **Trust**.
7. **Settings > Privacy & Security > Developer Mode**: turn it on. The phone restarts.
8. Open **LocalDevVPN** and tap **Connect**. Then open **SideStore** and sign in with the
   same Apple ID.
9. In SideStore go to **My Apps** and tap the **7 DAYS** counter next to SideStore to
   finish setup. If it asks about a certificate, tap **Yes / Refresh Now**.

You can unplug the phone now.

### 4. Install Corner

10. On the iPhone, open the Corner.ipa link above in **Safari** and download it. It goes to
    the **Files** app (Downloads).
11. In SideStore, go to **My Apps**, tap **+** (top left) and pick **Corner.ipa**.
12. Open Corner and allow the camera when asked.

**Updating:** download the new Corner.ipa and install it the same way with **+**. Don't
delete the old app first, or you lose your saved sessions.

**Refreshing:** SideStore refreshes in the background. To do it by hand, open
LocalDevVPN (Connect), then SideStore > My Apps and tap the days counter next to Corner.
If you let it run out, Corner just won't open until you refresh. Your data stays.

### If SideStore stops working

After an iOS update or a reset, the pairing file can break. Plug the phone into the PC,
open iloader, click **Delete Stored Pairing**, select the phone, tap Trust, then
**Manage Pairing File > Place** next to SideStore.
Guide: https://docs.sidestore.io/docs/advanced/pairing-file
Other errors: https://docs.sidestore.io/docs/troubleshooting/common-issues

---

## Option B: Sideloadly (works without LocalDevVPN; redo every 7 days from the PC)

1. Install iTunes **and iCloud** from Apple's website (not the Microsoft Store), then
   Sideloadly: https://sideloadly.io
2. Download Corner.ipa on the PC, plug in the iPhone, drag the file into Sideloadly,
   enter your Apple ID and click **Start**.
3. On the iPhone, trust your Apple ID and turn on Developer Mode (steps 6 and 7 above).
4. Every 7 days, plug in and click **Start** again.

---

## Privacy

Your Apple ID is only typed into iloader, SideStore or Sideloadly, on your own devices.
Corner itself has no accounts, no server and no analytics. Camera video stays on the
phone.
