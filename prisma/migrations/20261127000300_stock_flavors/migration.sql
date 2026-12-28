BEGIN;
ALTER TABLE product_variants ADD COLUMN flavor TEXT;
-- Nestes cadastros, o tamanho da grade representava o sabor da embalagem.
UPDATE product_variants v
SET flavor = CASE upper(s.name)
  WHEN 'CHOCOLATE' THEN 'Chocolate' WHEN 'MORANGO' THEN 'Morango'
  WHEN 'DOCE DE LEITE' THEN 'Doce de leite' WHEN 'PAÇOCA' THEN 'Paçoca'
  WHEN 'COOKIES' THEN 'Cookies' WHEN 'FRUTAS AMARELAS' THEN 'Frutas amarelas'
  WHEN 'BLACK ICE' THEN 'Black ice' WHEN 'UVA' THEN 'Uva' WHEN 'MARACUJÁ' THEN 'Maracujá'
  WHEN 'LIMÃO' THEN 'Limão' WHEN 'ENERGY' THEN 'Energy Drink'
  WHEN 'MAÇA VERDE' THEN 'Maçã verde' WHEN 'MAÇÃ VERDE' THEN 'Maçã verde'
  WHEN 'TROPICAL' THEN 'Tropical' END
FROM products p JOIN categories c ON c.id=p.category_id, sizes s, colors co
WHERE p.id=v.product_id AND s.id=v.size_id AND co.id=v.color_id
  AND c.stock_group='SUPPLEMENT' AND lower(co.name)='suplementos' AND NOT p.simple;
UPDATE product_variants v
SET flavor = CASE
  WHEN p.name ILIKE '%SABOR SALADA DE FRUTAS%' THEN 'Salada de frutas'
  WHEN p.name ILIKE '%SABOR FRUTAS VERMELHAS%' THEN 'Frutas vermelhas'
  WHEN p.name ILIKE '%SABOR ABACAXI%' THEN 'Abacaxi'
  WHEN p.name ILIKE '%SABOR LARANJA%' THEN 'Laranja'
  WHEN p.name ILIKE '%SABOR LIMAO%' OR p.name ILIKE '%SABOR LIMÃO%' THEN 'Limão'
  WHEN p.name ILIKE '%KIWI COM HORTELA%' THEN 'Kiwi com hortelã' END
FROM products p JOIN categories c ON c.id=p.category_id
WHERE p.id=v.product_id AND p.simple AND c.stock_group='SUPPLEMENT';
COMMIT;
