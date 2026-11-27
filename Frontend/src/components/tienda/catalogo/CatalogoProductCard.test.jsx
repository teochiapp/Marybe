import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import CatalogoProductCard from './CatalogoProductCard';

jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }), { virtual: true });
jest.mock('../../../hooks/useConfiguracionGeneral', () => ({ useConfiguracionGeneral: () => ({ config: {} }) }));
jest.mock('../../shared/FavoriteButton', () => () => null);
jest.mock('../../carrito/AddToCartModal', () => () => null);

const media = (name) => ({ url: `/uploads/${name}.jpg`, formats: { small: { url: `/uploads/small_${name}.jpg` } } });
const product = {
  id: 1, nombre: 'Esmalte', portada: media('producto'),
  variantes: [
    { id: 11, color_nombre: 'Rojo', volumen: '10 ml', precio: 1000, stock: 5, portada: media('rojo') },
    { id: 12, color_nombre: 'Rojo', volumen: '20 ml', precio: 2000, stock: 5, portada: media('rojo_20') },
    { id: 13, color_nombre: 'Azul', volumen: '20 ml', precio: 2200, stock: 5, portada: media('azul') },
    { id: 14, color_nombre: 'Negro', volumen: '10 ml', precio: 1200, stock: 5 },
  ],
};
const image = () => screen.getByRole('img', { name: 'Esmalte' });
const select = (name) => fireEvent.click(screen.getByRole('radio', { name }));

test('mantiene portada inicial y cambia solo la imagen visible al elegir color o tama?o', () => {
  render(<CatalogoProductCard product={product} strapiUrl="https://api.example.com/" />);
  expect(image()).toHaveAttribute('src', 'https://api.example.com/uploads/small_producto.jpg');
  expect(image()).toHaveAttribute('loading', 'lazy');
  expect(image()).toHaveAttribute('decoding', 'async');
  expect(screen.getAllByRole('img')).toHaveLength(1);
  select('Rojo');
  expect(image()).toHaveAttribute('src', 'https://api.example.com/uploads/small_rojo.jpg');
  select('20 ml');
  expect(image()).toHaveAttribute('src', 'https://api.example.com/uploads/small_rojo_20.jpg');
  select('Azul');
  expect(image()).toHaveAttribute('src', 'https://api.example.com/uploads/small_azul.jpg');
  // El selector sincroniza tama?o y color cuando la combinaci?n no existe.
  select('10 ml');
  expect(image()).toHaveAttribute('src', 'https://api.example.com/uploads/small_rojo.jpg');
  select('Negro');
  expect(image()).toHaveAttribute('src', 'https://api.example.com/uploads/small_producto.jpg');
  expect(screen.getAllByRole('img')).toHaveLength(1);
});

test.each([false, true])('resuelve medios de Strapi, URLs absolutas y originales sin formatos (attributes=%s)', (wrapped) => {
  const wrap = value => wrapped ? { data: { attributes: value } } : value;
  const attrs = { ...product, portada: wrap({ url: 'https://cdn.example.com/producto.jpg' }), variantes: [
    { ...product.variantes[0], portada: wrap({ url: 'https://cdn.example.com/rojo.jpg' }) },
  ] };
  render(<CatalogoProductCard product={wrapped ? { id: 1, attributes: attrs } : attrs} strapiUrl="https://api.example.com" />);
  expect(image()).toHaveAttribute('src', 'https://cdn.example.com/producto.jpg');
  select('Rojo');
  expect(image()).toHaveAttribute('src', 'https://cdn.example.com/rojo.jpg');
});

test('una imagen de variante rota vuelve a portada y permite elegir otra variante', () => {
  render(<CatalogoProductCard product={product} strapiUrl="https://api.example.com" />);
  select('Rojo');
  fireEvent.error(image());
  expect(image()).toHaveAttribute('src', 'https://api.example.com/uploads/small_producto.jpg');
  select('Azul');
  expect(image()).toHaveAttribute('src', 'https://api.example.com/uploads/small_azul.jpg');
  fireEvent.error(image());
  fireEvent.error(image());
  expect(screen.queryByRole('img', { name: 'Esmalte' })).not.toBeInTheDocument();
});

test('permite ver la variante con imagen aunque el producto no tenga portada', () => {
  render(<CatalogoProductCard product={{ ...product, portada: null }} strapiUrl="https://api.example.com" />);
  expect(screen.queryByRole('img', { name: 'Esmalte' })).not.toBeInTheDocument();
  select('Rojo');
  expect(image()).toHaveAttribute('src', 'https://api.example.com/uploads/small_rojo.jpg');
  select('Negro');
  expect(screen.queryByRole('img', { name: 'Esmalte' })).not.toBeInTheDocument();
});
