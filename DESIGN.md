# Design rules

## The idea

**The ordering page is a shopfront.** The restaurant's colour fills one solid sign with its name in heavy lettering, and the food sits right below. That colour then appears only on things you act on: the cart, the stepper, the main button, the current section. Everything else is black, white and food.

**The restaurant app is a kitchen clock.** Every order leads with one big figure, the minutes that matter now, readable from across the room. Colour means somebody has to do something: blue is new, orange is late, green is ready, red is an allergy. Quiet orders stay grey.

## Type

- Archivo Black ("Sign"): the restaurant name, headings, and the numbers people read at a distance.
- Geist: everything else. Nothing is smaller than 14px.
- Owners can choose Bold sign, Classic serif, Soft and round, or Friendly. The stored values are `system`, `serif`, `rounded` and `humanist`. Any other stored value shows as Bold sign.

## Colour

Tokens are at the top of `styles.css` and `restaurant/app.css`, with a light and a dark set. Never write a colour anywhere else. The owner's colour is checked in code, so text on it turns black or white and stays readable.

## Rules that keep it consistent

1. No shadows and no glow. Separate things with space first, then one thin line.
2. Buttons are at least 44px tall, and the main one is 48px or more.
3. Add and its stepper are the same size in the same place.
4. No text or badge on a food photo. A dish without a photo shows its first letter, never another dish's picture.
5. One main button per screen, and it names what happens next.
6. Orders are sorted by urgency: accept, then due soonest, then scheduled. Ready orders turn orange after 10 minutes.
7. If something is not connected, say so.
8. If saving fails, say so where the person is looking. Never show success first.
9. Motion is one short rise on the dish sheet, and it is off when the device asks for less motion.

## Menu shapes

The owner's section layout picks the shape: `deal` is a sideways row of large photos, `signature` is photo tiles, `classic` is a list with the photo on the right, and `drink_tiles` is compact rows.

## Check before releasing

Widths 320, 390, 768 and 1280, light and dark, large text, open and closed hours, and each PIN role.
