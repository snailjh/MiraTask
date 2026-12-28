import assert from 'node:assert/strict';
import test from 'node:test';
import { hexColor, inkOn, swatchStyle } from '../web/src/livenote/swatch.ts';

test('a color code alone in a cell names its color', () => {
  assert.equal(hexColor('#D7DF20'), '#d7df20');
  assert.equal(hexColor(' #fff '), '#ffffff');
  assert.equal(hexColor('-'), null);
  assert.equal(hexColor('#D7DF2'), null);
  assert.equal(hexColor('메인 #D7DF20'), null);
});

test('letters are dark on light colors and white on dark ones', () => {
  assert.equal(inkOn('#d7df20'), '#1d2125');
  assert.equal(inkOn('#dcdddf'), '#1d2125');
  assert.equal(inkOn('#000000'), '#ffffff');
  assert.equal(inkOn('#0065b3'), '#ffffff');
  assert.equal(swatchStyle('#000'), 'background-color: #000000; color: #ffffff;');
});
