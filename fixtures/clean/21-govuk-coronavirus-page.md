The GOV.UK coronavirus page, gov.uk/coronavirus, is the definitive source of government guidance and support related to COVID-19. Government information is split into clear categories like health and wellbeing, or housing and accommodation. You can use this page to find out how your business can offer support, how to protect extremely vulnerable people, or how to get tested.

A multidisciplinary team designed, built, and shipped the page in under 5 days. Since going live on 20 March, the page has received tens of millions of views and helped people find the answers to important questions.

The page design and content remain under constant review so it stays responsive to user needs.

In this blog post, we discuss the design decisions behind the page, how we built it, how it’s been iterated, and how it’s performed under huge site traffic.

## **Going from brief to live**

Our brief was to design a page that would help people quickly find the coronavirus content relevant to them. It had a tight turnaround time, needed to be accessible and easy to use, and stand up under large, potentially record, page views.

We knew our designs needed to appropriately reference the branding of the wider government public information campaign, which is different to GOV.UK’s content-focused style. Our design also needed to incorporate NHS branding. This was crucial as we needed to prominently signpost users to urgent healthcare content.

The page was therefore a mix of needs: getting users to urgent information, making sure it was recognisably part of the wider public information campaign whilst ensuring navigation and branding was joined-up with the rest of GOV.UK. We solved this using the GOV.UK brand colours and interaction elements with minimal changes, adding the campaign-related lime green as an accent.

We used an accordion pattern for the page, which lets people show and hide sections of related content on a page. This pattern was previously tested in the GDS user research lab so we knew it would help people navigate through a content-heavy page.

We relied heavily on the GOV.UK Design System – a collection of styles, components and patterns – to build the page at pace, ensure a consistent look across GOV.UK, and know our work would be accessible. Everything in our design system meets Web Content Accessibility Guidelines (WCAG) 2.1 Level AA so it was invaluable for creating the page. In addition to this, we had an internal accessibility review with users who had access needs to remove unnecessary obstacles to our content.

We also used the NHS Design System for inspiration for things that are not yet in the GOV.UK Design System, like the action link component. This component was adapted to create a stronger call to action link that did not rely on being a Start button.

## **Mobile first**

The coronavirus landing page is designed for mobile first, with the desktop view as an alternative.

We know the majority of the traffic to GOV.UK is from mobile devices. In February 2020, 62.03% of users accessed GOV.UK through mobile and in March 2020 this increased to 70.63%.

This influenced our graphic design approach and required us to be strict in our prioritisation of content. The extra space available on desktop is more forgiving, and can lead to visual compromises being made. These then make things difficult when it comes to mobile. Designing for mobile first forces you to make the difficult decisions about information hierarchy upfront, making the subsequent work for desktop much simpler.

Designers and content designers worked together on the designs using what we’ve named ‘content sketches’. These are a single column table in a Google Doc, split into rows where each row represents different content. This lets content designers make decisions on the priority order and importance of various elements. This sketch then informs the page design, rather than content designers having to fit their words to available design components.

## **Iteration**

As Stephen’s tweet mentions, we knew this page design would need to evolve rapidly based on feedback from user research and performance analysis, but also to accommodate the growing amount of guidance and new services being made available.

Our first live iteration put government announcements at the top of the page to reflect the early public interest in the announcements of new rules and financial support. However, our research and analysis confirmed that the underlying need, and most interaction, was with the guidance and support itself. Our subsequent re-organisation of the page reflected this better understanding of the frequency and urgency of user needs. So, we moved guidance and support to the top and provided simple, clear labels for each section of the page. As the page grew, this made it easier for users to skim and get quickly to part of the page they needed.

The most important piece of guidance we wanted users to find was the social distancing rules. Our performance analysis quickly showed these weren’t being found as often as we hoped. As a result we introduced a clear call to action to the header, using the Action link arrow element adapted from the NHS design system. This made the route to this guidance simpler and increased click-throughs. We also added the arrow element to the sitewide coronavirus banner, which helped increase the number of users coming to the page.

At the same time the graphic assets – the icons saying ‘Stay at home, Protect the NHS, Save lives’ – were moved up to sit alongside the page title. This meant campaign messaging could be included and given prominence, but without taking focus from the content or the call to action. These can be updated as government messaging evolves.

The page colours changed from lime and black to yellow and black as the government public information campaign evolved. We also changed our use of white text on black in the header area. Whilst our initial design met accessibility standards, feedback from some users said that the very high contrast paragraph text was proving difficult to read, particularly for those with dyslexia. This was updated to white on dark grey in the next version.
