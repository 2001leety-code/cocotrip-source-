// @vitest-environment jsdom
//
// 2026-12-23 — 비건을 골라도 한국 치킨을 "꼭 먹을 음식" 으로 고를 수 있었다. 고른 음식은 일정에 식사로 들어간다.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WizardStep1Food } from '../../src/components/WizardForm/WizardStep1Food';
import { KOREAN_BUCKET_LIST } from '../../src/components/WizardForm/data';
import { DIET_BLOCKED_DISHES, dishBlockedByDiet, dishesForDiet, foodStylesForDiet } from '../../api/_shared/diet-dishes.js';
import { buildFoodPrefSnippet } from '../../api/_food_helper.js';
import { shapeRequest } from '../../api/_ai_core/requestShaper.js';
import { normalizeQuickPreviewIntent } from '../../api/_shared/quickPreviewIntent.js';

afterEach(cleanup);

const show = (diets: string[], setSpiceLevel = vi.fn()) => {
  render(<WizardStep1Food {...({
    p: {}, isMobile: false, dietPrefs: [], dietaryRestrictions: diets, priceRange: 'Any', spiceLevel: 'medium', bucketDishes: [],
    toggleDiet: vi.fn(), toggleDietaryRestriction: vi.fn(), setPriceRange: vi.fn(), setSpiceLevel, toggleBucketDish: vi.fn(),
    dietaryConsent: true, setDietaryConsent: vi.fn(), onPrev: vi.fn(), onNext: vi.fn(),
  } as unknown as React.ComponentProps<typeof WizardStep1Food>)} />);
  return setSpiceLevel;
};
const dish = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

describe('dishes a diet rules out', () => {
  it.each(['Vegan', 'Vegetarian'])('%s closes meat, seafood and broth dishes and keeps bibimbap', (diet) => {
    show([diet]);
    for (const name of ['Korean BBQ', 'Korean fried chicken', 'Tteokbokki', 'Samgyetang', 'Naengmyeon', 'Sundubu jjigae']) {
      expect(dish(name).disabled, name).toBe(true);
      expect(dish(name).title).toContain(diet);
    }
    expect(dish('Bibimbap').disabled).toBe(false);
  });

  it('Halal still closes only the pork dishes', () => {
    show(['Halal']);
    expect(dish('Korean BBQ').disabled).toBe(true);
    expect(dish('Samgyetang').disabled).toBe(false);
  });

  it('spice level can be set without picking a cuisine first', () => {
    const setSpiceLevel = show([]);
    fireEvent.click(screen.getByRole('button', { name: /No spice/ }));
    expect(setSpiceLevel).toHaveBeenCalledWith('none');
  });

  it('every blocked key is a real dish key', () => {
    for (const keys of Object.values(DIET_BLOCKED_DISHES)) for (const key of keys) expect(KOREAN_BUCKET_LIST).toContain(key);
  });

  it('the server drops them too, whatever an old page or link sends', () => {
    expect(buildFoodPrefSnippet({ bucketDishes: ['kfc', 'bibimbap'], dietaryRestrictions: ['Vegan'] })).toEqual({ bucket_list_dishes: ['bibimbap'] });
    expect(normalizeQuickPreviewIntent({ destination: 'Seoul', bucketDishes: ['kfc', 'bibimbap'], dietaryRestrictions: ['Vegetarian'] }).intent.bucketDishes).toEqual(['bibimbap']);
    expect(dishesForDiet(['kfc'], [])).toEqual(['kfc']);
    expect(foodStylesForDiet(['Meat', 'Street'], ['Vegan'])).toEqual(['Street']);
    expect(dishBlockedByDiet('kfc', ['vegan'])).toBe('Vegan');
  });

  it('seafood and meat styles go too, in the flat fields and in the explicit intent', () => {
    const sent = { regions: ['Seoul'], dietPrefs: ['Seafood', 'Meat', 'Street'], dietaryRestrictions: ['Vegan'], bucketDishes: ['kfc', 'bibimbap'] };
    const flat = shapeRequest(sent, '');
    expect(flat.dietPrefs).toEqual(['Street']);
    expect(flat.dietaryRestrictions).toEqual(['Vegan']);
    const both = shapeRequest({
      ...sent,
      planner_intent_v1: { version: 1, foodStyles: ['Seafood', 'Street'], dietaryRestrictions: ['Vegan'], bucketDishes: ['kfc', 'bibimbap'] },
    }, '');
    expect(both.plannerIntent.foodStyles).toEqual(['Street']);
    expect(both.plannerIntent.bucketDishes).toEqual(['bibimbap']);
    expect(normalizeQuickPreviewIntent({ destination: 'Seoul', ...sent }).intent.dietPrefs).toEqual(['Street']);
  });

  it('an old request that names the diet among the food styles keeps the diet and loses the dish', () => {
    const old = shapeRequest({ regions: ['Seoul'], dietPrefs: ['Vegan', 'Seafood'], bucketDishes: ['kfc'] }, '');
    expect(old.dietPrefs).toEqual(['Vegan']);
    expect(old.bucketDishes).toEqual([]);
  });

  it('without a vegan or vegetarian choice nothing is dropped', () => {
    const r = shapeRequest({ regions: ['Seoul'], dietPrefs: ['Seafood', 'Meat'], dietaryRestrictions: ['Halal'] }, '');
    expect(r.dietPrefs).toEqual(['Seafood', 'Meat']);
  });
});
