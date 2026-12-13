-- v0.383 : Ma charte, polices des affiches (textes et titre) choisies parmi les polices gratuites d'Affichage.
ALTER TABLE "studio_brands" ADD COLUMN "poster_font" text;--> statement-breakpoint
ALTER TABLE "studio_brands" ADD COLUMN "poster_font_titre" text;
