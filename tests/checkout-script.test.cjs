"use strict";

// The pay control's decision, its script, and the three things about it that can be proved without a
// browser.
//
// No browser exists in this suite, so the networkless half of the checkout is proved in the only way
// available: the decision is a function over two values rather than a branch inside an effect, and a
// function can be asked both of its questions. What is asserted here is that the questions have the
// answers the page needs — a script that never arrived produces a step rather than a dead button, and a
// script that did arrive produces the one action that opens a checkout — plus that the words beside them
// are the words the control renders, and that neither the address of the script nor the absence of one
// particular provider key is left to a reader's memory.
//
// The live half of the same claim is the smoke checklist's step 13, which a person runs against a real
// browser and a real network. The two have to agree, and the way they are made to is that this file
// asserts the decision rather than the component: a checklist step that says "unplug the network, press
// the control, read the sentence" is asking the same question `checkoutControlFor` answers, and neither
// can drift without the other failing.

