# Design rules

## The idea

**The ordering page is small, clean and dense.** Noor asked for this on 2026-12-21: close to how Uber's app feels, with as much detail on screen as reads comfortably. No big restaurant banner and no big photos. The restaurant gets one compact header (small photo, name, hours, delivery price), then the menu starts. Its colour marks only what you act on: the stepper, the cart, the main button, the current section.

**The restaurant app is a kitchen clock.** It has the same small, dense look as the ordering page, with no large panels of colour except one: when an order comes in, the whole screen turns the theme colour and says how many are waiting. Tapping an order opens its details, with the default prep time and plus and minus buttons that move it by 5 minutes. Every order leads with the minutes that matter now, and two or more orders fit on a phone screen. Tablets show Live, Ready and In delivery side by side with no tabs; phones keep the tabs. Colour means somebody has to do something: orange is late, green is ready, red is an allergy. Quiet orders stay grey. An order card shows only who, how long, what to cook and one button; everything else is inside the order (Noor found the fuller cards cluttered). Saffron gold (#f4a51c), with dark brown (#2a1408) on it, is the PlateBy colour Noor picked on 2026-12-31. Buttons, the new-order screen and thin markers are gold; menus, links and the logo stay dark (Noor, Dec 31). To change every button colour, change --btn in restaurant/app.css. It is used for buttons, the open tab and the new-order screen.

## Type

- The ordering page uses Libre Franklin (Noor, Dec 31: a more formal typeface). The restaurant app uses Geist. Body is 15px, details are 14px, and page headings are 22 to 26px. Only the money total is larger (32px). Nothing is smaller than 14px.
- Owners can choose Clean, Classic serif, Soft and round, or Friendly. The stored values are `system`, `serif`, `rounded` and `humanist`. Any other stored value shows as Clean.

## Colour

Tokens are at the top of `styles.css` and `restaurant/app.css`, with a light and a dark set. Never write a colour anywhere else. The owner's colour is checked in code, so text on it turns black or white and stays readable.

## Rules that keep it consistent

1. No shadows and no glow. Separate things with space first, then one thin line.
2. Everything tappable has at least a 44px touch area, and main buttons are 48px or more.
3. Add is a 36px round plus with a 48px touch area. It opens into the stepper from the same corner, so nothing moves.
4. No text or badge on a food photo. A dish without a photo shows its first letter, never another dish's picture.
5. One main button per screen, and it names what happens next.
6. Orders are sorted by urgency: accept, then due soonest, then scheduled. Ready orders turn orange after 10 minutes.
7. If something is not connected, say so.
8. If saving fails, say so where the person is looking. Never show success first.
9. Motion is one short rise on the dish sheet, and it is off when the device asks for less motion.

## The ordering page since 3.10.0 (Noor approved the "Cleaner look", Dec 31)

Less text, more pictures. The menu shows a picture, the name and the price; the description, sizes and extras are on the dish. A dish without a photo gets a drawing of its kind of food (`food.js`), never another dish's photo; food with no match gets a covered plate, and a section that is mostly unmatched shows no pictures. Sections are round pictures, using a photo of one of their own dishes when there is one. When most dishes of a section have photos they become big cards. Choices are chips, and several long lists take turns behind their names. Checkout is two pages: details and total, then payment. The first button names the next thing missing and never pays. On a computer the order stays beside the menu. The big time on tracking is the kitchen's own promise, never a guess of the driver's arrival.

## Menu shapes

`deal` is a sideways row of small cards. Everything else is a row with the name, price, diet and description on the left and a 92px photo on the right (64px for `drink_tiles`). Tablets and computers show rows in two columns.

## Check before releasing

Widths 320, 390, 768 and 1280, light and dark, large text, open and closed hours, and each PIN role.
